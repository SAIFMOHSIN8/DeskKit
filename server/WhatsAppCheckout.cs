using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;

internal enum WhatsAppStage
{
    Accepted = 4,
    Failed = 5,
    // Keep the old Twilio queue states (0–3) separate from new WPPConnect orders.
    ReceiptPending = 6,
    ReceiptClaimed = 7,
}

internal sealed class WhatsAppCheckout(
    HttpClient http, IConfiguration configuration, ILogger<WhatsAppCheckout> logger)
{
    private readonly string sessionName = configuration["WppConnect:Session"]?.Trim() ?? "deskkit";
    private readonly string sessionToken = configuration["WppConnect:SessionToken"]?.Trim() ?? "";
    private readonly string testPhone = configuration["WppConnect:TestPhone"]?.Trim() ?? "";

    private readonly string recipientMode = configuration["WppConnect:RecipientMode"]?.Trim() ?? "test";

    public bool AllowsOmanRecipients => recipientMode == "oman";
    public string TestPhone => testPhone;
    public bool Enabled => sessionToken.Length > 0
        && Regex.IsMatch(sessionName, @"\A[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}\z")
        && (AllowsOmanRecipients || (recipientMode == "test" && IsOmanPhone(testPhone)));

    public static bool IsOmanPhone(string phone) => Regex.IsMatch(phone, @"\A\+968[0-9]{8}\z");

    public bool Accepts(string phone) => Enabled && IsOmanPhone(phone)
        && (AllowsOmanRecipients || phone == testPhone);

    public static void MapEndpoints(RouteGroupBuilder api)
    {
        api.MapGet("/whatsapp/options", (HttpContext context, WhatsAppCheckout whatsApp) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            return Results.Ok(new
            {
                enabled = whatsApp.Enabled,
                omanRecipients = whatsApp.AllowsOmanRecipients,
            });
        });
    }

    public async Task<bool> IsConnected(CancellationToken cancellationToken)
    {
        using var request = CreateRequest(HttpMethod.Get, "check-connection-session");
        try
        {
            using var response = await http.SendAsync(request, cancellationToken);
            return response.IsSuccessStatusCode
                && await response.Content.ReadFromJsonAsync<SessionResult>(cancellationToken) is { Status: true };
        }
        catch (Exception problem) when (IsTransportFailure(problem, cancellationToken))
        {
            return false;
        }
    }

    public async Task<HttpStatusCode?> SendReceipt(Order order, byte[] pdf, CancellationToken cancellationToken)
    {
        var orderNumber = $"DK-{order.Id:D4}";
        var caption = order.WhatsAppArabic
            ? $"تم تأكيد طلبك من ديسك كِت رقم {orderNumber}. تجد إيصال الطلب مرفقًا."
            : $"Your DeskKit order #{orderNumber} is confirmed. Your receipt is attached.";

        using var request = CreateRequest(HttpMethod.Post, "send-file-base64");
        request.Content = JsonContent.Create(new
        {
            phone = order.Phone.TrimStart('+'),
            filename = $"DeskKit-Receipt-{orderNumber}.pdf",
            caption,
            base64 = "data:application/pdf;base64," + Convert.ToBase64String(pdf),
        });

        try
        {
            using var response = await http.SendAsync(request, cancellationToken);
            if (!response.IsSuccessStatusCode)
                logger.LogWarning("WPPConnect receipt request for order {OrderId} returned HTTP {Status}.",
                    order.Id, (int)response.StatusCode);
            return response.StatusCode;
        }
        catch (Exception problem) when (IsTransportFailure(problem, cancellationToken))
        {
            logger.LogWarning("WPPConnect receipt request for order {OrderId} ended with {ErrorType}.",
                order.Id, problem.GetType().Name);
            return null;
        }
    }

    private HttpRequestMessage CreateRequest(HttpMethod method, string route) =>
        new(method, $"http://wppconnect:21465/api/{sessionName}/{route}")
        {
            Headers = { Authorization = new AuthenticationHeaderValue("Bearer", sessionToken) },
        };

    private static bool IsTransportFailure(Exception problem, CancellationToken cancellationToken) =>
        problem is HttpRequestException or IOException or JsonException
        || (problem is OperationCanceledException && !cancellationToken.IsCancellationRequested);

    private sealed record SessionResult(bool Status);
}

internal sealed class WhatsAppNotifications(
    IServiceScopeFactory scopes, ILogger<WhatsAppNotifications> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(4));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                await using var scope = scopes.CreateAsyncScope();
                var whatsApp = scope.ServiceProvider.GetRequiredService<WhatsAppCheckout>();
                if (!whatsApp.Enabled) continue;

                var db = scope.ServiceProvider.GetRequiredService<StoreDb>();
                await SendNext(db, whatsApp, stoppingToken);
            }
            catch (Exception problem) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogWarning("DeskKit could not process WhatsApp notifications ({ErrorType}).", problem.GetType().Name);
            }
        }
    }

    private async Task SendNext(StoreDb db, WhatsAppCheckout whatsApp, CancellationToken cancellationToken)
    {
        var waiting = db.Orders.Where(order => order.CancelledAt == null
            && (order.ThawaniReference == null || order.PaidAt != null)
            && order.WhatsAppStage == WhatsAppStage.ReceiptPending);
        if (!whatsApp.AllowsOmanRecipients)
        {
            var testPhone = whatsApp.TestPhone;
            waiting = waiting.Where(order => order.Phone == testPhone);
        }
        var order = await waiting.AsNoTracking().Include(row => row.Items).OrderBy(row => row.Id)
            .FirstOrDefaultAsync(cancellationToken);
        if (order is null || !await whatsApp.IsConnected(cancellationToken)) return;

        // Claim before sending so concurrent workers cannot submit the same receipt.
        var count = await waiting.Where(row => row.Id == order.Id)
            .ExecuteUpdateAsync(setters => setters.SetProperty(row => row.WhatsAppStage, (WhatsAppStage?)WhatsAppStage.ReceiptClaimed),
                cancellationToken);
        if (count == 0) return;

        var next = WhatsAppStage.Failed;
        try
        {
            var pdf = WhatsAppReceipt.Create(order);
            var status = await whatsApp.SendReceipt(order, pdf, cancellationToken);
            next = status switch
            {
                HttpStatusCode.TooManyRequests => WhatsAppStage.ReceiptPending,
                HttpStatusCode.Created => WhatsAppStage.Accepted,
                _ => WhatsAppStage.Failed,
            };
        }
        catch (Exception problem) when (!cancellationToken.IsCancellationRequested)
        {
            logger.LogWarning("DeskKit could not prepare the WhatsApp receipt for order {OrderId} ({ErrorType}).",
                order.Id, problem.GetType().Name);
        }

        await db.Orders.Where(row => row.Id == order.Id && row.WhatsAppStage == WhatsAppStage.ReceiptClaimed)
            .ExecuteUpdateAsync(setters => setters.SetProperty(row => row.WhatsAppStage, (WhatsAppStage?)next), cancellationToken);
    }
}
