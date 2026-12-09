using System.Globalization;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

var builder = WebApplication.CreateBuilder(args);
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

builder.Services.AddAuthentication(IdentityConstants.ApplicationScheme)
    .AddIdentityCookies();
builder.Services.AddAuthorization();

var app = builder.Build();
await using (var scope = app.Services.CreateAsyncScope())
{
    var db = scope.ServiceProvider.GetRequiredService<StoreDb>();
    await db.Database.EnsureCreatedAsync();
    await StoreSeeder.SeedAsync(scope.ServiceProvider, builder.Configuration["Seed:VendorPassword"]);
}

app.UseDefaultFiles();
app.UseStaticFiles();
app.UseAuthentication();
app.UseAuthorization();

var api = app.MapGroup("/api");
api.MapGet("/products", async (StoreDb db) =>
    await db.Products.AsNoTracking().OrderBy(product => product.Id)
        .Select(product => new CatalogProduct(product.Id, product.Sku, product.Vendor.StoreName,
            product.Category, product.Name, product.Description, product.Price, product.ImageUrl))
        .ToListAsync());

api.MapPost("/orders", async (CheckoutInput input, StoreDb db) =>
{
    var name = input.Name?.Trim() ?? string.Empty;
    var phone = input.Phone?.Trim();
    var address = input.Address?.Trim() ?? string.Empty;
    if (string.IsNullOrWhiteSpace(phone) || !Regex.IsMatch(phone, @"^\+[1-9][0-9]{7,14}$"))
    {
        return Bad("Enter a valid phone number with its country code.");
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
    var products = await db.Products.Include(product => product.Vendor)
        .Where(product => ids.Contains(product.Id)).ToDictionaryAsync(product => product.Id);
    if (products.Count != ids.Length)
    {
        return Bad("An item in your cart is unavailable. Refresh the catalog and try again.");
    }

    var order = new Order { CustomerName = name, Phone = phone, Address = address };
    foreach (var line in input.Items)
    {
        var product = products[line.ProductId];
        order.Items.Add(new OrderItem
        {
            ProductId = product.Id, ProductName = product.Name, VendorId = product.VendorId,
            VendorName = product.Vendor.StoreName, Quantity = line.Quantity, UnitPrice = product.Price
        });
    }

    order.Total = order.Items.Sum(item => item.UnitPrice * item.Quantity);
    db.Orders.Add(order);
    await db.SaveChangesAsync();
    return Results.Ok(new
    {
        orderId = $"DK-{order.Id:D4}",
        order.Total,
        items = order.Items.Select(item => new { item.ProductName, item.VendorName, item.Quantity, item.UnitPrice })
    });
});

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
});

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
});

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
        .Select(product => new CatalogProduct(product.Id, product.Sku, product.Vendor.StoreName,
            product.Category, product.Name, product.Description, product.Price, product.ImageUrl))
        .ToListAsync();
}).RequireAuthorization();

vendors.MapPost("/products", async (ProductInput input, HttpContext context, UserManager<Vendor> users, StoreDb db) =>
{
    var vendor = await users.GetUserAsync(context.User);
    if (vendor is null) return Results.Unauthorized();

    var name = input.Name?.Trim();
    var description = input.Description?.Trim();
    var imageUrl = input.ImageUrl?.Trim();
    if (string.IsNullOrWhiteSpace(name) || name.Length > 100
        || string.IsNullOrWhiteSpace(description) || description.Length > 500
        || input.Price is < 0.001m or > 99999m || decimal.Round(input.Price, 3) != input.Price
        || string.IsNullOrWhiteSpace(imageUrl) || imageUrl.Length > 2048
        || !Uri.TryCreate(imageUrl, UriKind.Absolute, out var uri) || uri.Scheme != Uri.UriSchemeHttps
        || input.Category is not ("Monitors" or "Keyboards" or "Mice" or "Desk Accessories" or "Connectivity"))
    {
        return Bad("Enter a name, description, category, price to three decimal places, and HTTPS image URL.");
    }

    var product = new Product
    {
        VendorId = vendor.Id, Sku = Guid.NewGuid().ToString("N", CultureInfo.InvariantCulture),
        Name = name, Category = input.Category!, Description = description, Price = input.Price, ImageUrl = imageUrl
    };
    db.Products.Add(product);
    await db.SaveChangesAsync();
    return Results.Ok(new CatalogProduct(product.Id, product.Sku, vendor.StoreName,
        product.Category, product.Name, product.Description, product.Price, product.ImageUrl));
}).RequireAuthorization();

app.Map("/api/{**path}", () => Results.NotFound());
app.MapFallbackToFile("index.html");
await app.RunAsync();

static IResult Bad(string message) => Results.BadRequest(new { message });

record CheckoutInput(string? Phone, List<CartLine>? Items, string? Name = null, string? Address = null);
record CartLine(int ProductId, int Quantity);
record RegisterInput(string? StoreName, string? Email, string? Password);
record LoginInput(string? Email, string? Password);
record ProductInput(string? Name, string? Category, string? Description, decimal Price, string? ImageUrl);
