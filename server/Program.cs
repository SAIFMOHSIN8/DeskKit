using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);
builder.WebHost.ConfigureKestrel(options => options.Limits.MaxRequestBodySize = 8 * 1024 * 1024);
var connection = builder.Configuration.GetConnectionString("DeskKit")
    ?? throw new InvalidOperationException("Set ConnectionStrings__DeskKit to your SQL Server connection string.");

builder.Services.AddDbContext<StoreDb>(options => options.UseSqlServer(connection));
builder.Services.AddIdentityCore<Vendor>(options =>
{
    options.User.RequireUniqueEmail = true;
    options.Password.RequiredLength = 8;
})
    .AddEntityFrameworkStores<StoreDb>()
    .AddSignInManager();

var authentication = builder.Services.AddAuthentication(IdentityConstants.ApplicationScheme);
authentication.AddIdentityCookies();
builder.Services.AddHttpClient<ThawaniCheckout>(client => client.Timeout = TimeSpan.FromSeconds(8))
    .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false });
builder.Services.AddHostedService<PendingThawaniPayments>();
builder.Services.AddHttpClient<WhatsAppCheckout>(client => client.Timeout = TimeSpan.FromSeconds(20))
    .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false });
builder.Services.AddHostedService<WhatsAppNotifications>();
QuestPDF.Settings.License = QuestPDF.Infrastructure.LicenseType.Community;
// Unsupported characters in customer-entered names must not prevent delivery of the receipt.
QuestPDF.Settings.ThrowOnMissingTextGlyphs = false;
var googleConfigured = CheckoutAccounts.AddCustomerSignIn(authentication, builder.Configuration);
builder.Services.AddAuthorization();
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.OnRejected = (rejection, cancellationToken) =>
    {
        if (rejection.Lease.TryGetMetadata(MetadataName.RetryAfter, out var retry))
        {
            rejection.HttpContext.Response.Headers.RetryAfter =
                Math.Max(1, (int)Math.Ceiling(retry.TotalSeconds)).ToString(System.Globalization.CultureInfo.InvariantCulture);
        }
        return new ValueTask(rejection.HttpContext.Response.WriteAsJsonAsync(
            new { message = "Too many attempts. Wait a little and try again." }, cancellationToken));
    };
    LimitRequests(options, "seller-login", 12, TimeSpan.FromMinutes(1));
    LimitRequests(options, "seller-registration", 8, TimeSpan.FromMinutes(10));
    LimitRequests(options, "guest-checkout", 20, TimeSpan.FromMinutes(1));
    LimitRequests(options, "product-review", 8, TimeSpan.FromMinutes(10));
});

var app = builder.Build();
await using (var scope = app.Services.CreateAsyncScope())
{
    var db = scope.ServiceProvider.GetRequiredService<StoreDb>();
    await db.Database.EnsureCreatedAsync();
    await db.UpgradeDemoSchemaAsync();
    await StoreSeeder.SeedAsync(scope.ServiceProvider, builder.Configuration["Seed:VendorPassword"]);
}

app.UseDefaultFiles();
app.UseStaticFiles();
app.UseRouting();
app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();

var api = app.MapGroup("/api");
CheckoutAccounts.MapCheckoutAccounts(api, googleConfigured);
ThawaniCheckout.MapEndpoints(api);
WhatsAppCheckout.MapEndpoints(api);
ProductReviews.MapEndpoints(api);
api.MapGet("/product-photos/{id:guid}", async (Guid id, HttpContext context, StoreDb db) =>
{
    var photo = await db.ProductPhotos.AsNoTracking().SingleOrDefaultAsync(item => item.Id == id);
    if (photo is null) return Results.NotFound();

    context.Response.Headers["X-Content-Type-Options"] = "nosniff";
    context.Response.Headers["Content-Security-Policy"] = "default-src 'none'; sandbox";
    context.Response.Headers.CacheControl = "public, max-age=86400";
    return Results.File(photo.Data, photo.ContentType);
});

api.MapGet("/products", async (StoreDb db) =>
    await db.Products.AsNoTracking().Where(product => !product.IsHidden).OrderBy(product => product.Id)
        .Select(product => new CatalogProduct(product.Id, product.Sku, product.Vendor.StoreName,
            product.Category, product.Name, product.Description, product.Price, product.ImageUrl, product.StockQuantity))
        .ToListAsync());

api.MapPost("/orders", async (CheckoutInput input, HttpContext context, StoreDb db, ThawaniCheckout thawani,
    WhatsAppCheckout whatsApp, CancellationToken cancellationToken) =>
{
    if (input.PayOnline && !thawani.Enabled) return Bad("Online test payments are unavailable.");
    var name = input.Name?.Trim() ?? string.Empty;
    var phone = input.Phone?.Trim();
    var address = input.Address?.Trim() ?? string.Empty;
    if (name.Length == 0)
    {
        return Bad("Enter your full name.");
    }

    if (string.IsNullOrEmpty(phone) || !WhatsAppCheckout.IsOmanPhone(phone))
    {
        return Bad("Enter exactly 8 digits after +968.");
    }

    if (OmanLocations.Find(input.GovernorateId, input.WilayatId) is null)
    {
        return Bad("Select an Oman governorate and a wilayat within it.");
    }

    if (input.WhatsAppReceipt && whatsApp.Enabled && !whatsApp.Accepts(phone))
    {
        return Bad("WhatsApp is available only for the configured test phone. Uncheck the option or use that number.");
    }

    if (name.Length > 100 || address.Length > 400)
    {
        return Bad("The name or delivery address is too long.");
    }

    if (input.Items is not { Count: > 0 and <= 50 }
        || input.Items.Any(line => line.ProductId < 1 || line.Quantity is < 1 or > 20)
        || input.Items.Select(line => line.ProductId).Distinct().Count() != input.Items.Count)
    {
        return Bad("Review your cart. Each product quantity must be between 1 and 20.");
    }

    var ids = input.Items.Select(line => line.ProductId).ToArray();
    var products = await db.Products.AsNoTracking().Include(product => product.Vendor)
        .Where(product => ids.Contains(product.Id)).ToDictionaryAsync(product => product.Id, cancellationToken);
    if (products.Count != ids.Length)
    {
        return Bad("An item in your cart is unavailable. Refresh the catalog and try again.");
    }

    var customer = input.UseGoogleAccount ? await CheckoutAccounts.GetCustomer(context) : null;
    if (input.UseGoogleAccount && customer is null) return CheckoutAccounts.Expired();

    await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
    // Lock product rows in the same order across orders. A null count remains untracked.
    foreach (var line in input.Items.OrderBy(line => line.ProductId))
    {
        var updated = await db.Products.Where(product => product.Id == line.ProductId && !product.IsHidden
                && (product.StockQuantity == null || product.StockQuantity >= line.Quantity))
            .ExecuteUpdateAsync(setters => setters.SetProperty(product => product.StockQuantity,
                product => product.StockQuantity - line.Quantity), cancellationToken);
        if (updated == 1) continue;

        await transaction.RollbackAsync(cancellationToken);
        var availableQuantity = await db.Products.AsNoTracking()
            .Where(product => product.Id == line.ProductId && !product.IsHidden)
            .Select(product => product.StockQuantity).SingleOrDefaultAsync(cancellationToken) ?? 0;
        var unavailableProduct = products[line.ProductId];
        return Results.Conflict(new
        {
            message = "Stock changed. Review your cart and try again.",
            stockConflict = new { unavailableProduct.Sku, availableQuantity }
        });
    }

    var trackedProducts = (await db.Products.AsNoTracking()
        .Where(product => ids.Contains(product.Id) && product.StockQuantity != null)
        .Select(product => product.Id).ToListAsync(cancellationToken)).ToHashSet();
    var order = new Order
    {
        CustomerName = name, Phone = phone, Address = address, CustomerGoogleId = customer?.Id,
        GovernorateId = input.GovernorateId, WilayatId = input.WilayatId,
        WhatsAppStage = input.WhatsAppReceipt && whatsApp.Accepts(phone) ? WhatsAppStage.ReceiptPending : null,
        WhatsAppArabic = input.Language == "ar",
    };
    foreach (var line in input.Items)
    {
        var product = products[line.ProductId];
        order.Items.Add(new OrderItem
        {
            ProductId = product.Id, ProductName = product.Name, VendorId = product.VendorId,
            VendorName = product.Vendor.StoreName, Quantity = line.Quantity, UnitPrice = product.Price,
            StockReserved = trackedProducts.Contains(product.Id)
        });
    }

    order.Total = order.Items.Sum(item => item.UnitPrice * item.Quantity);
    if (input.PayOnline)
    {
        if (order.Total <= 0 || order.Total * 1000 > int.MaxValue)
            return Bad("This order total is outside the online payment range.");

        // Do not publish the payment link before its order and stock reservation are saved.
        order.ThawaniReference = Guid.NewGuid();
        order.ThawaniSessionId = await thawani.CreateSession(order, cancellationToken);
        if (order.ThawaniSessionId is null) return ThawaniCheckout.Unavailable();
    }

    db.Orders.Add(order);
    await db.SaveChangesAsync(cancellationToken);
    await transaction.CommitAsync(cancellationToken);
    if (order.ThawaniReference is Guid reference)
    {
        return Results.Ok(new { reference = reference.ToString("N"), checkoutUrl = thawani.PaymentUrl(order.ThawaniSessionId!) });
    }
    return Results.Ok(OrderReceipt.From(order));
}).RequireRateLimiting("guest-checkout");

api.MapPut("/operations/orders/{id:int}/cancel", OrderCancellation.Cancel).RequireAuthorization();

var vendors = api.MapGroup("/vendors");
vendors.MapPost("/register", async (RegisterInput input, UserManager<Vendor> users, SignInManager<Vendor> signIn) =>
{
    var storeName = input.StoreName?.Trim();
    var email = input.Email?.Trim();
    if (string.IsNullOrWhiteSpace(storeName) || storeName.Length > 80 || string.IsNullOrWhiteSpace(email)
        || email.Length > 254 || !System.Net.Mail.MailAddress.TryCreate(email, out _)
        || string.IsNullOrEmpty(input.Password) || input.Password.Length > 128)
    {
        return Bad("Enter a store name, valid email, and password.");
    }

    var vendor = new Vendor { StoreName = storeName, UserName = email, Email = email };
    var result = await users.CreateAsync(vendor, input.Password);
    if (!result.Succeeded)
    {
        return Bad(string.Join(" ", result.Errors.Select(error => error.Description)));
    }

    await signIn.SignInAsync(vendor, isPersistent: false);
    return Results.Ok(new { vendor.StoreName });
}).RequireRateLimiting("seller-registration");

vendors.MapPost("/login", async (LoginInput input, UserManager<Vendor> users, SignInManager<Vendor> signIn) =>
{
    if (string.IsNullOrWhiteSpace(input.Email) || string.IsNullOrEmpty(input.Password))
    {
        return Bad("Enter your email and password.");
    }

    var vendor = await users.FindByEmailAsync(input.Email.Trim());
    if (vendor is null || !(await signIn.PasswordSignInAsync(vendor, input.Password, false, true)).Succeeded)
    {
        return Results.Json(new { message = "The email or password is incorrect." }, statusCode: 401);
    }

    return Results.Ok(new { vendor.StoreName });
}).RequireRateLimiting("seller-login");

vendors.MapGet("/me", async (HttpContext context, UserManager<Vendor> users) =>
{
    var vendor = await users.GetUserAsync(context.User);
    return vendor is null ? Results.Unauthorized() : Results.Ok(new { vendor.StoreName });
}).RequireAuthorization();

vendors.MapPost("/logout", async (SignInManager<Vendor> signIn) =>
{
    await signIn.SignOutAsync();
    return Results.NoContent();
}).RequireAuthorization();

vendors.MapGet("/products", async (HttpContext context, UserManager<Vendor> users, StoreDb db) =>
{
    var vendorId = users.GetUserId(context.User);
    return await db.Products.AsNoTracking().Where(product => product.VendorId == vendorId)
        .OrderByDescending(product => product.Id)
        .Select(product => new SellerProduct(product.Id, product.Sku, product.Vendor.StoreName,
            product.Category, product.Name, product.Description, product.Price, product.ImageUrl, product.IsHidden,
            product.StockQuantity))
        .ToListAsync();
}).RequireAuthorization();

vendors.MapGet("/sales", SellerSales.List).RequireAuthorization();
vendors.MapGet("/orders", SellerOrders.List).RequireAuthorization();
vendors.MapPut("/orders/{id:int}/ready", SellerOrders.MarkReady).RequireAuthorization();

vendors.MapPost("/products", ProductListings.Create).RequireAuthorization();
vendors.MapPut("/products/{id:int}", ProductListings.Edit).RequireAuthorization();
vendors.MapPut("/products/{id:int}/visibility", ProductListings.SetVisibility).RequireAuthorization();

app.Map("/api/{**path}", () => Results.NotFound());
app.MapFallbackToFile("index.html");
await app.RunAsync();

static void LimitRequests(RateLimiterOptions options, string name, int limit, TimeSpan window)
{
    options.AddPolicy(name, context => RateLimitPartition.GetFixedWindowLimiter(
        context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = limit, Window = window }));
}

static IResult Bad(string message) => Results.BadRequest(new { message });

record CheckoutInput(
    string? Phone, List<CartLine>? Items, string? Name = null, string? Address = null, bool UseGoogleAccount = false,
    bool PayOnline = false, bool WhatsAppReceipt = false, string? Language = null,
    string? GovernorateId = null, string? WilayatId = null);
record CartLine(int ProductId, int Quantity);
record RegisterInput(string? StoreName, string? Email, string? Password);
record LoginInput(string? Email, string? Password);

internal static class OrderReceipt
{
    public static object From(Order order) => new
    {
        orderId = $"DK-{order.Id:D4}",
        name = order.CustomerName,
        order.Phone,
        location = OmanLocations.Find(order.GovernorateId, order.WilayatId),
        order.Total,
        paidOnline = order.PaidAt.HasValue,
        items = order.Items.Select(item => new { item.ProductName, item.VendorName, item.Quantity, item.UnitPrice }),
    };
}
