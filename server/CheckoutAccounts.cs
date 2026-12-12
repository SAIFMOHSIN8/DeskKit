using System.Security.Claims;
using Microsoft.AspNetCore.Authentication;

internal static class CheckoutAccounts
{
    public const string CustomerScheme = "DeskKitCustomer";
    private const string GoogleScheme = "CheckoutGoogle";
    private const string Checkout = "/#checkout";
    private const string FailedCheckout = "/?checkoutSignIn=failed#checkout";
    private const string MissingSession = "Your Google sign-in has expired. Sign in again or continue as a guest.";

    public static bool AddCustomerSignIn(AuthenticationBuilder authentication, IConfiguration config)
    {
        authentication.AddCookie(CustomerScheme, options =>
        {
            options.Cookie.Name = "DeskKit.Customer";
            options.Cookie.HttpOnly = true;
            options.Cookie.SameSite = SameSiteMode.Lax;
            options.Cookie.SecurePolicy = CookieSecurePolicy.SameAsRequest;
            options.ExpireTimeSpan = TimeSpan.FromHours(8);
            options.SlidingExpiration = false;
        });

        var clientId = config["Google:ClientId"];
        var clientSecret = config["Google:ClientSecret"];
        if (string.IsNullOrWhiteSpace(clientId) || string.IsNullOrWhiteSpace(clientSecret)) return false;

        authentication.AddGoogle(GoogleScheme, options =>
        {
            options.SignInScheme = CustomerScheme;
            options.ClientId = clientId;
            options.ClientSecret = clientSecret;
            options.CallbackPath = "/signin-google";
            options.UsePkce = true;
            options.SaveTokens = false;
            options.Scope.Remove("email");
            options.CorrelationCookie.SameSite = SameSiteMode.Lax;
            options.CorrelationCookie.SecurePolicy = CookieSecurePolicy.SameAsRequest;
            options.Events.OnRemoteFailure = context =>
            {
                context.Response.Redirect(FailedCheckout);
                context.HandleResponse();
                return Task.CompletedTask;
            };
        });
        return true;
    }

    public static void MapCheckoutAccounts(RouteGroupBuilder api, bool googleConfigured)
    {
        var checkout = api.MapGroup("/checkout");
        checkout.MapGet("/session", async (HttpContext context) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            var customer = await GetCustomer(context);
            return Results.Ok(new
            {
                googleEnabled = googleConfigured && CanUseGoogle(context.Request),
                customer = customer is null ? null : new { customer.Name },
            });
        });

        checkout.MapGet("/google", (HttpContext context) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            if (!googleConfigured || !CanUseGoogle(context.Request)) return Results.Redirect(FailedCheckout);

            // Return to the same checkout after Google. The cart is saved in the browser.
            return Results.Challenge(new AuthenticationProperties { RedirectUri = Checkout }, [GoogleScheme]);
        });

        checkout.MapDelete("/session", async (HttpContext context) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            await context.SignOutAsync(CustomerScheme);
            return Results.NoContent();
        });
    }

    public static async Task<CheckoutCustomer?> GetCustomer(HttpContext context)
    {
        var session = await context.AuthenticateAsync(CustomerScheme);
        if (!session.Succeeded || session.Principal is not { } principal) return null;

        var id = principal.FindFirstValue(ClaimTypes.NameIdentifier);
        return string.IsNullOrWhiteSpace(id) || id.Length > 255
            ? null : new CheckoutCustomer(id, principal.Identity?.Name);
    }

    public static IResult Expired() => Results.Json(new { message = MissingSession }, statusCode: 401);

    private static bool CanUseGoogle(HttpRequest request) =>
        request.IsHttps || (request.Host.Host is "localhost" or "127.0.0.1" or "[::1]" or "::1");
}

internal sealed record CheckoutCustomer(string Id, string? Name);
