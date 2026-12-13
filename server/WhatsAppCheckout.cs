using System.Globalization;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;

internal enum WhatsAppStage
{
    ConfirmationPending = 0,
    ConfirmationClaimed = 1,
    ReceiptPending = 2,
    ReceiptClaimed = 3,
    Accepted = 4,
    Failed = 5,
}

internal sealed class WhatsAppCheckout(
    HttpClient http, IConfiguration configuration, IDataProtectionProvider protection, ILogger<WhatsAppCheckout> logger)
{
    private const string SandboxSender = "whatsapp:+14155238886";
    private readonly string accountSid = configuration["Twilio:AccountSid"]?.Trim() ?? "";
    private readonly string authToken = configuration["Twilio:AuthToken"]?.Trim() ?? "";
    private readonly Uri? mediaOrigin = ReadMediaOrigin(configuration["Twilio:MediaOrigin"]);
    private readonly ITimeLimitedDataProtector receiptToken =
        protection.CreateProtector("DeskKit.WhatsAppReceipt.v1").ToTimeLimitedDataProtector();

    public bool Enabled => Regex.IsMatch(accountSid, @"\AAC[0-9a-fA-F]{32}\z")
        && authToken.Length > 0 && mediaOrigin is not null;

    public static void MapEndpoints(RouteGroupBuilder api)
    {
        api.MapGet("/whatsapp/options", (HttpContext context, WhatsAppCheckout whatsApp) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            return Results.Ok(new { enabled = whatsApp.Enabled });
        });
        api.MapMethods("/whatsapp/receipts/DeskKit-Receipt-DK-{id:int}.pdf",
            [HttpMethods.Get, HttpMethods.Head], GetReceipt);
    }

    public async Task<HttpStatusCode?> Send(Order order, bool sendReceipt, CancellationToken cancellationToken)
    {
        var message = new Dictionary<string, string>
        {
            ["From"] = SandboxSender,
            ["To"] = "whatsapp:" + order.Phone,
        };
        var orderNumber = $"DK-{order.Id:D4}";
        if (sendReceipt)
        {
            var id = order.Id.ToString(CultureInfo.InvariantCulture);
            var token = receiptToken.Protect(id, TimeSpan.FromHours(1));
            var pdfUrl = new Uri(mediaOrigin!, $"api/whatsapp/receipts/DeskKit-Receipt-{orderNumber}.pdf");
            message["MediaUrl"] = QueryHelpers.AddQueryString(pdfUrl.AbsoluteUri, "ticket", token);
        }
        else
        {
            message["Body"] = order.WhatsAppArabic
                ? $"تم تأكيد طلبك من ديسك كِت رقم {orderNumber}. سنرسل الإيصال بصيغة PDF في رسالة منفصلة."
                : $"Your DeskKit order #{orderNumber} is confirmed. Your PDF receipt will follow in a separate message.";
        }

        using var request = new HttpRequestMessage(HttpMethod.Post,
            $"https://api.twilio.com/2010-04-01/Accounts/{accountSid}/Messages.json")
        {
            Content = new FormUrlEncodedContent(message),
        };
        var credentials = Convert.ToBase64String(Encoding.UTF8.GetBytes($"{accountSid}:{authToken}"));
        request.Headers.Authorization = new AuthenticationHeaderValue("Basic", credentials);

        try
        {
            using var response = await http.SendAsync(request, cancellationToken);
            if (!response.IsSuccessStatusCode)
                logger.LogWarning("Twilio rejected the WhatsApp message for order {OrderId}: HTTP {Status}.",
                    order.Id, (int)response.StatusCode);
            return response.StatusCode;
        }
        catch (Exception problem) when (problem is HttpRequestException or IOException
            || (problem is OperationCanceledException && !cancellationToken.IsCancellationRequested))
        {
            logger.LogWarning("Twilio WhatsApp request for order {OrderId} ended with {ErrorType}.",
                order.Id, problem.GetType().Name);
            return null;
        }
    }

    private static async Task<IResult> GetReceipt(
        int id, string? ticket, HttpContext context, WhatsAppCheckout whatsApp, StoreDb db,
        CancellationToken cancellationToken)
    {
        context.Response.Headers.CacheControl = "private, no-store";
        context.Response.Headers["X-Content-Type-Options"] = "nosniff";
        if (!whatsApp.Enabled || !whatsApp.ValidTicket(id, ticket)) return Results.NotFound();

        var order = await db.Orders.AsNoTracking().Include(row => row.Items)
            .SingleOrDefaultAsync(row => row.Id == id && row.WhatsAppStage != null
                && (row.ThawaniReference == null || row.PaidAt != null), cancellationToken);
        if (order is null) return Results.NotFound();
        return Results.File(WhatsAppReceipt.Create(order), "application/pdf", $"DeskKit-Receipt-DK-{order.Id:D4}.pdf");
    }

    private bool ValidTicket(int id, string? ticket)
    {
        if (string.IsNullOrWhiteSpace(ticket) || ticket.Length > 512) return false;
        try
        {
            return receiptToken.Unprotect(ticket) == id.ToString(CultureInfo.InvariantCulture);
        }
        catch (Exception problem) when (problem is CryptographicException or FormatException)
        {
            return false;
        }
    }

    private static Uri? ReadMediaOrigin(string? value)
    {
        if (!Uri.TryCreate(value?.Trim(), UriKind.Absolute, out var uri) || uri.Scheme != "https"
            || uri.IsLoopback || uri.UserInfo.Length != 0 || uri.PathAndQuery != "/" || uri.Fragment.Length != 0)
            return null;
        return uri;
    }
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

    private static async Task SendNext(StoreDb db, WhatsAppCheckout whatsApp, CancellationToken cancellationToken)
    {
        var waiting = db.Orders.Where(order => order.CancelledAt == null
            && (order.ThawaniReference == null || order.PaidAt != null)
            && (order.WhatsAppStage == WhatsAppStage.ConfirmationPending || order.WhatsAppStage == WhatsAppStage.ReceiptPending));
        var order = await waiting.AsNoTracking().OrderBy(row => row.Id).FirstOrDefaultAsync(cancellationToken);
        if (order is null) return;

        var sendReceipt = order.WhatsAppStage == WhatsAppStage.ReceiptPending;
        var claimed = sendReceipt ? WhatsAppStage.ReceiptClaimed : WhatsAppStage.ConfirmationClaimed;
        var count = await waiting.Where(row => row.Id == order.Id && row.WhatsAppStage == order.WhatsAppStage)
            .ExecuteUpdateAsync(setters => setters.SetProperty(row => row.WhatsAppStage, (WhatsAppStage?)claimed), cancellationToken);
        if (count == 0) return;

        // Reserve the send before calling Twilio. An ambiguous network failure must not duplicate a message.
        var status = await whatsApp.Send(order, sendReceipt, cancellationToken);
        var next = status switch
        {
            HttpStatusCode.TooManyRequests => order.WhatsAppStage,
            HttpStatusCode.Created => sendReceipt ? WhatsAppStage.Accepted : WhatsAppStage.ReceiptPending,
            _ => WhatsAppStage.Failed,
        };
        await db.Orders.Where(row => row.Id == order.Id && row.WhatsAppStage == claimed)
            .ExecuteUpdateAsync(setters => setters.SetProperty(row => row.WhatsAppStage, next), cancellationToken);
    }
}
