using System.Text.Json;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;

public sealed class Vendor : IdentityUser
{
    public string StoreName { get; set; } = "";
}

public sealed class Product
{
    public int Id { get; set; }
    public string Sku { get; set; } = "";
    public string VendorId { get; set; } = "";
    public Vendor Vendor { get; set; } = null!;
    public string Category { get; set; } = "";
    public string Name { get; set; } = "";
    public string Description { get; set; } = "";
    public decimal Price { get; set; }
    public string ImageUrl { get; set; } = "";
}

public sealed class Order
{
    public int Id { get; set; }
    public string CustomerName { get; set; } = "";
    public string Phone { get; set; } = "";
    public string Address { get; set; } = "";
    public decimal Total { get; set; }
    public DateTimeOffset PlacedAt { get; set; } = DateTimeOffset.UtcNow;
    public List<OrderItem> Items { get; set; } = [];
}

public sealed class OrderItem
{
    public int Id { get; set; }
    public int OrderId { get; set; }
    public int ProductId { get; set; }
    public string ProductName { get; set; } = "";
    public string VendorId { get; set; } = "";
    public string VendorName { get; set; } = "";
    public int Quantity { get; set; }
    public decimal UnitPrice { get; set; }
}

public sealed class StoreDb(DbContextOptions<StoreDb> options) : IdentityDbContext<Vendor>(options)
{
    public DbSet<Product> Products => Set<Product>();
    public DbSet<Order> Orders => Set<Order>();
    public DbSet<OrderItem> OrderItems => Set<OrderItem>();

    protected override void OnModelCreating(ModelBuilder model)
    {
        base.OnModelCreating(model);
        model.Entity<Vendor>().Property(vendor => vendor.StoreName).HasMaxLength(80);
        model.Entity<Product>().Property(product => product.Price).HasPrecision(12, 3);
        model.Entity<Product>().Property(product => product.Sku).HasMaxLength(40);
        model.Entity<Product>().HasIndex(product => product.Sku).IsUnique();
        model.Entity<Order>().Property(order => order.Total).HasPrecision(15, 3);
        model.Entity<OrderItem>().Property(item => item.UnitPrice).HasPrecision(12, 3);
    }
}

public sealed record CatalogProduct(
    int Id, string Sku, string VendorName, string Category, string Name, string Description,
    decimal Price, string ImageUrl
);

public static class StoreSeeder
{
    public static async Task SeedAsync(IServiceProvider services, string? seedPassword)
    {
        var db = services.GetRequiredService<StoreDb>();
        var users = services.GetRequiredService<UserManager<Vendor>>();
        var path = Path.Combine(AppContext.BaseDirectory, "catalog.json");
        var rows = JsonSerializer.Deserialize<CatalogProduct[]>(
            await File.ReadAllTextAsync(path), new JsonSerializerOptions(JsonSerializerDefaults.Web)
        ) ?? throw new InvalidOperationException("The catalog seed file is empty.");

        var knownSkus = (await db.Products.Select(product => product.Sku).ToListAsync()).ToHashSet();
        foreach (var group in rows.GroupBy(row => row.VendorName))
        {
            var slug = group.First().Sku.Split('-')[0].ToLowerInvariant();
            var email = $"{slug}@deskkit.example";
            var vendor = await users.FindByEmailAsync(email);
            if (vendor is null)
            {
                vendor = new Vendor { UserName = email, Email = email, StoreName = group.Key };
                var created = string.IsNullOrWhiteSpace(seedPassword)
                    ? await users.CreateAsync(vendor)
                    : await users.CreateAsync(vendor, seedPassword);
                if (!created.Succeeded)
                {
                    throw new InvalidOperationException(string.Join(", ", created.Errors.Select(error => error.Description)));
                }
            }

            foreach (var row in group.Where(row => !knownSkus.Contains(row.Sku)))
            {
                db.Products.Add(new Product
                {
                    Sku = row.Sku, VendorId = vendor.Id, Name = row.Name, Category = row.Category,
                    Description = row.Description, Price = row.Price, ImageUrl = row.ImageUrl
                });
            }
        }

        await db.SaveChangesAsync();
    }
}
