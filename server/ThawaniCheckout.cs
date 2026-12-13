using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;

internal sealed class ThawaniCheckout(
    HttpClient http, IConfiguration configuration, ILogger<ThawaniCheckout> logger)
{
    private const string Gateway = "https://uatcheckout.thawani.om";
    private const string Sessions = Gateway + "/api/v1/checkout/session";
    private const string TemporarilyUnavailable = "Could not verify or start the test payment. Try again.";
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower,
    };

    private readonly string? secretKey = configuration["Thawani:SecretKey"]?.Trim();
    private readonly string? publishableKey = configuration["Thawani:PublishableKey"]?.Trim();
    private readonly Uri? returnOrigin = ReadOrigin(configuration["Thawani:ReturnOrigin"]);

    public bool Enabled => !string.IsNullOrWhiteSpace(secretKey)
        && !string.IsNullOrWhiteSpace(publishableKey) && returnOrigin is not null;

    public static void MapEndpoints(RouteGroupBuilder api)
    {
        api.MapGet("/payments/options", (ThawaniCheckout gateway) => Results.Ok(new { online = gateway.Enabled }));
        api.MapPost("/payments/status", CheckStatus).RequireRateLimiting("guest-checkout");
    }

    public async Task<string?> CreateSession(Order order, CancellationToken cancellationToken)
    {
        var reference = order.ThawaniReference!.Value.ToString("N");
        var returnUrl = new Uri(returnOrigin!, $"#payment/{reference}").AbsoluteUri;
        using var request = new HttpRequestMessage(HttpMethod.Post, Sessions)
        {
            Content = JsonContent.Create(new
            {
                clientReferenceId = reference,
                mode = "payment",
                products = new[] { new { name = "DeskKit order", quantity = 1, unitAmount = AmountInBaisa(order.Total) } },
                successUrl = returnUrl,
                cancelUrl = returnUrl,
            }, options: Json),
        };
        var session = await Send(request, cancellationToken);
        return session is not null
            && Regex.IsMatch(session.SessionId ?? "", @"\Acheckout_[A-Za-z0-9_-]{1,119}\z")
            && MatchesOrder(session, order) ? session.SessionId : null;
    }

    public string PaymentUrl(string sessionId) =>
        $"{Gateway}/pay/{Uri.EscapeDataString(sessionId)}?key={Uri.EscapeDataString(publishableKey!)}";

    public async Task<bool> Reconcile(Order order, StoreDb db, CancellationToken cancellationToken)
    {
        if (order.PaidAt.HasValue || order.CancelledAt.HasValue) return true;
        if (!Enabled) return false;

        var checkedAt = DateTimeOffset.UtcNow;
        using var request = new HttpRequestMessage(HttpMethod.Get, $"{Sessions}/{Uri.EscapeDataString(order.ThawaniSessionId!)}");
        var session = await Send(request, cancellationToken);
        if (session is null || session.SessionId != order.ThawaniSessionId || !MatchesOrder(session, order))
            return false;

        var pending = db.Orders.Where(row => row.Id == order.Id && row.PaidAt == null && row.CancelledAt == null);
        if (session.PaymentStatus == "paid")
        {
            await pending.ExecuteUpdateAsync(setters => setters.SetProperty(row => row.PaidAt, checkedAt), cancellationToken);
            return true;
        }

        if (session.PaymentStatus != "cancelled"
            && !(session.PaymentStatus == "unpaid" && session.ExpireAt <= checkedAt))
            return session.PaymentStatus == "unpaid";

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var cancelled = await pending.ExecuteUpdateAsync(
            setters => setters.SetProperty(row => row.CancelledAt, checkedAt), cancellationToken);
        if (cancelled > 0 && !await OrderCancellation.RestoreStock(order.Id, db, cancellationToken))
            return false;

        await transaction.CommitAsync(cancellationToken);
        return true;
    }

    private static async Task<IResult> CheckStatus(
        PaymentStatusInput input, HttpContext context, ThawaniCheckout gateway, StoreDb db, CancellationToken cancellationToken)
    {
        context.Response.Headers.CacheControl = "no-store";
        if (!Guid.TryParseExact(input.Reference, "N", out var reference)) return Results.NotFound();
        var orders = db.Orders.AsNoTracking().Where(order => order.ThawaniReference == reference);
        var order = await orders.SingleOrDefaultAsync(cancellationToken);
        if (order is null) return Results.NotFound();
        if (!await gateway.Reconcile(order, db, cancellationToken)) return Unavailable();

        order = await orders.Include(row => row.Items).SingleAsync(cancellationToken);
        if (order.CancelledAt.HasValue) return Results.Ok(new { status = "cancelled" });
        if (order.PaidAt.HasValue) return Results.Ok(new { status = "paid", receipt = OrderReceipt.From(order) });
        return Results.Ok(new { status = "pending", checkoutUrl = gateway.PaymentUrl(order.ThawaniSessionId!) });
    }

    public static IResult Unavailable() =>
        Results.Json(new { message = TemporarilyUnavailable }, statusCode: StatusCodes.Status503ServiceUnavailable);

    private async Task<Session?> Send(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        request.Headers.Add("Thawani-Api-Key", secretKey);
        try
        {
            using var response = await http.SendAsync(request, cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                logger.LogWarning("Thawani test API returned HTTP {StatusCode}.", (int)response.StatusCode);
                return null;
            }

            var body = await response.Content.ReadFromJsonAsync<SessionResponse>(Json, cancellationToken);
            return body is { Success: true } ? body.Data : null;
        }
        catch (Exception problem) when (problem is HttpRequestException or IOException or JsonException
            || (problem is OperationCanceledException && !cancellationToken.IsCancellationRequested))
        {
            logger.LogWarning("Thawani test API request failed ({ErrorType}).", problem.GetType().Name);
            return null;
        }
    }

    private static bool MatchesOrder(Session session, Order order) =>
        session.ClientReferenceId == order.ThawaniReference?.ToString("N")
        && session.Currency == "OMR" && session.TotalAmount == AmountInBaisa(order.Total);

    private static int AmountInBaisa(decimal amount) => decimal.ToInt32(amount * 1000);

    private static Uri? ReadOrigin(string? value)
    {
        if (!Uri.TryCreate(value, UriKind.Absolute, out var uri)
            || (uri.Scheme != "https" && !(uri.Scheme == "http" && uri.IsLoopback))
            || uri.UserInfo.Length != 0 || uri.PathAndQuery != "/" || uri.Fragment.Length != 0)
            return null;
        return uri;
    }

    private sealed record PaymentStatusInput(string? Reference);
    private sealed record SessionResponse(bool Success, Session? Data);
    private sealed record Session(
        string? SessionId, string? ClientReferenceId, string? PaymentStatus, int? TotalAmount,
        string? Currency, DateTimeOffset? ExpireAt);
}

internal sealed class PendingThawaniPayments(
    IServiceScopeFactory scopes, ILogger<PendingThawaniPayments> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMinutes(1));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                var gateway = scope.ServiceProvider.GetRequiredService<ThawaniCheckout>();
                if (!gateway.Enabled) continue;

                var db = scope.ServiceProvider.GetRequiredService<StoreDb>();
                var lastId = 0;
                while (!stoppingToken.IsCancellationRequested)
                {
                    var orders = await db.Orders.AsNoTracking()
                        .Where(order => order.Id > lastId && order.ThawaniReference != null
                            && order.PaidAt == null && order.CancelledAt == null)
                        .OrderBy(order => order.Id).Take(25).ToListAsync(stoppingToken);
                    if (orders.Count == 0) break;
                    foreach (var order in orders)
                    {
                        await gateway.Reconcile(order, db, stoppingToken);
                    }
                    lastId = orders[^1].Id;
                }
            }
            catch (Exception problem) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogWarning("Could not reconcile pending Thawani payments ({ErrorType}).", problem.GetType().Name);
            }
        }
    }
}
