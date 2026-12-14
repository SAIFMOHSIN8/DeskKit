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
    public bool IsHidden { get; set; }
    public int? StockQuantity { get; set; }
}

public sealed class ProductPhoto
{
    public Guid Id { get; set; }
    public string ContentType { get; set; } = "";
    public byte[] Data { get; set; } = [];
}

public sealed class Order
{
    public int Id { get; set; }
    public string? CustomerGoogleId { get; set; }
    public string CustomerName { get; set; } = "";
    public string Phone { get; set; } = "";
    public string Address { get; set; } = "";
    public string? GovernorateId { get; set; }
    public string? WilayatId { get; set; }
    public decimal Total { get; set; }
    public DateTimeOffset PlacedAt { get; set; } = DateTimeOffset.UtcNow;
    public DateTimeOffset? CancelledAt { get; set; }
    public Guid? ThawaniReference { get; set; }
    public string? ThawaniSessionId { get; set; }
    public DateTimeOffset? PaidAt { get; set; }
    internal WhatsAppStage? WhatsAppStage { get; set; }
    public bool WhatsAppArabic { get; set; }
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
    public bool StockReserved { get; set; }
    public DateTimeOffset? ReadyForPickupAt { get; set; }
}

public sealed class StoreDb(DbContextOptions<StoreDb> options) : IdentityDbContext<Vendor>(options)
{
    public DbSet<Product> Products => Set<Product>();
    public DbSet<ProductPhoto> ProductPhotos => Set<ProductPhoto>();
    public DbSet<ProductReview> ProductReviews => Set<ProductReview>();
    public DbSet<Order> Orders => Set<Order>();
    public DbSet<OrderItem> OrderItems => Set<OrderItem>();

    public Task UpgradeDemoSchemaAsync() => Database.ExecuteSqlRawAsync("""
        SET XACT_ABORT ON;
        BEGIN TRANSACTION;
        DECLARE @lockResult int;
        EXEC @lockResult = sys.sp_getapplock @Resource = N'DeskKitSchema',
            @LockMode = N'Exclusive', @LockOwner = N'Transaction', @LockTimeout = 30000;
        IF @lockResult < 0
        BEGIN
            ROLLBACK TRANSACTION;
            THROW 50001, 'Could not lock the DeskKit schema for an update.', 1;
        END;
        IF OBJECT_ID(N'dbo.ProductPhotos', N'U') IS NULL
            CREATE TABLE dbo.ProductPhotos (
                Id uniqueidentifier NOT NULL PRIMARY KEY,
                ContentType nvarchar(32) NOT NULL,
                Data varbinary(max) NOT NULL
            );
        IF COL_LENGTH(N'dbo.Products', N'IsHidden') IS NULL
            ALTER TABLE dbo.Products ADD IsHidden bit NOT NULL
                CONSTRAINT DF_Products_IsHidden DEFAULT (0);
        IF COL_LENGTH(N'dbo.Products', N'StockQuantity') IS NULL
            ALTER TABLE dbo.Products ADD StockQuantity int NULL
                CONSTRAINT CK_Products_StockQuantity CHECK (StockQuantity >= 0);
        IF COL_LENGTH(N'dbo.OrderItems', N'ReadyForPickupAt') IS NULL
            ALTER TABLE dbo.OrderItems ADD ReadyForPickupAt datetimeoffset NULL;
        IF COL_LENGTH(N'dbo.OrderItems', N'StockReserved') IS NULL
            ALTER TABLE dbo.OrderItems ADD StockReserved bit NOT NULL
                CONSTRAINT DF_OrderItems_StockReserved DEFAULT (0);
        IF COL_LENGTH(N'dbo.Orders', N'CustomerGoogleId') IS NULL
            ALTER TABLE dbo.Orders ADD CustomerGoogleId nvarchar(255) NULL;
        IF COL_LENGTH(N'dbo.Orders', N'CancelledAt') IS NULL
            ALTER TABLE dbo.Orders ADD CancelledAt datetimeoffset NULL;
        IF COL_LENGTH(N'dbo.Orders', N'ThawaniReference') IS NULL
            ALTER TABLE dbo.Orders ADD ThawaniReference uniqueidentifier NULL,
                ThawaniSessionId nvarchar(128) NULL, PaidAt datetimeoffset NULL;
        IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'dbo.Orders')
                AND name = N'IX_Orders_ThawaniReference')
            EXEC(N'CREATE UNIQUE INDEX IX_Orders_ThawaniReference ON dbo.Orders (ThawaniReference)
                WHERE ThawaniReference IS NOT NULL');
        IF COL_LENGTH(N'dbo.Orders', N'WhatsAppStage') IS NULL
            ALTER TABLE dbo.Orders ADD WhatsAppStage int NULL,
                WhatsAppArabic bit NOT NULL CONSTRAINT DF_Orders_WhatsAppArabic DEFAULT (0);
        IF COL_LENGTH(N'dbo.Orders', N'GovernorateId') IS NULL
            ALTER TABLE dbo.Orders ADD GovernorateId nvarchar(40) NULL;
        IF COL_LENGTH(N'dbo.Orders', N'WilayatId') IS NULL
            ALTER TABLE dbo.Orders ADD WilayatId nvarchar(40) NULL;
        IF OBJECT_ID(N'dbo.ProductReviews', N'U') IS NULL
        BEGIN
            CREATE TABLE dbo.ProductReviews (
                Id int IDENTITY(1,1) NOT NULL PRIMARY KEY,
                ProductId int NOT NULL REFERENCES dbo.Products(Id),
                OrderId int NOT NULL REFERENCES dbo.Orders(Id),
                Rating int NOT NULL CONSTRAINT CK_ProductReviews_Rating CHECK (Rating BETWEEN 1 AND 5),
                Comment nvarchar(1000) NOT NULL,
                PublishedAt datetimeoffset NOT NULL
            );
            CREATE UNIQUE INDEX IX_ProductReviews_ProductId_OrderId ON dbo.ProductReviews(ProductId, OrderId);
            CREATE INDEX IX_ProductReviews_OrderId ON dbo.ProductReviews(OrderId);
        END;
        COMMIT TRANSACTION;
        """);

    protected override void OnModelCreating(ModelBuilder model)
    {
        base.OnModelCreating(model);
        model.Entity<Vendor>().Property(vendor => vendor.StoreName).HasMaxLength(80);
        model.Entity<Product>().Property(product => product.Price).HasPrecision(12, 3);
        model.Entity<Product>().Property(product => product.Sku).HasMaxLength(40);
        model.Entity<Product>().ToTable(table => table.HasCheckConstraint(
            "CK_Products_StockQuantity", "[StockQuantity] >= 0"));
        model.Entity<Product>().Property(product => product.StockQuantity).IsConcurrencyToken();
        model.Entity<Product>().HasIndex(product => product.Sku).IsUnique();
        model.Entity<ProductPhoto>().Property(photo => photo.ContentType).HasMaxLength(32);
        model.Entity<ProductReview>(review =>
        {
            review.Property(item => item.Comment).HasMaxLength(1000);
            review.HasIndex(item => new { item.ProductId, item.OrderId }).IsUnique();
            review.HasOne<Product>().WithMany().HasForeignKey(item => item.ProductId).OnDelete(DeleteBehavior.NoAction);
            review.HasOne<Order>().WithMany().HasForeignKey(item => item.OrderId).OnDelete(DeleteBehavior.NoAction);
            review.ToTable(table => table.HasCheckConstraint("CK_ProductReviews_Rating", "[Rating] BETWEEN 1 AND 5"));
        });
        model.Entity<Order>().Property(order => order.GovernorateId).HasMaxLength(40);
        model.Entity<Order>().Property(order => order.WilayatId).HasMaxLength(40);
        model.Entity<Order>().Property(order => order.CustomerGoogleId).HasMaxLength(255);
        model.Entity<Order>().Property(order => order.ThawaniSessionId).HasMaxLength(128);
        model.Entity<Order>().HasIndex(order => order.ThawaniReference).IsUnique();
        model.Entity<Order>().Property(order => order.WhatsAppStage);
        model.Entity<Order>().Property(order => order.Total).HasPrecision(15, 3);
        model.Entity<OrderItem>().Property(item => item.UnitPrice).HasPrecision(12, 3);
    }
}

public sealed record CatalogProduct(
    int Id, string Sku, string VendorName, string Category, string Name, string Description,
    decimal Price, string ImageUrl, int? StockQuantity = null
);

public sealed record SellerProduct(
    int Id, string Sku, string VendorName, string Category, string Name, string Description,
    decimal Price, string ImageUrl, bool IsHidden, int? StockQuantity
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

        await using var transaction = await db.Database.BeginTransactionAsync();
        await db.Database.ExecuteSqlRawAsync("""
            DECLARE @lockResult int;
            EXEC @lockResult = sys.sp_getapplock @Resource = N'DeskKitCatalogSeed',
                @LockMode = N'Exclusive', @LockOwner = N'Transaction', @LockTimeout = 30000;
            IF @lockResult < 0 THROW 50002, 'Could not lock the DeskKit catalog for seeding.', 1;
            """);
        var existingStock = await db.Products.AsNoTracking()
            .ToDictionaryAsync(product => product.Sku, product => product.StockQuantity, StringComparer.OrdinalIgnoreCase);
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

            foreach (var row in group)
            {
                if (existingStock.TryGetValue(row.Sku, out var currentStock))
                {
                    if (currentStock is null && row.StockQuantity is int startingStock)
                    {
                        await db.Products.Where(product => product.Sku == row.Sku && product.VendorId == vendor.Id
                                && product.StockQuantity == null)
                            .ExecuteUpdateAsync(setters => setters.SetProperty(product => product.StockQuantity, startingStock));
                    }
                    continue;
                }
                db.Products.Add(new Product
                {
                    Sku = row.Sku, VendorId = vendor.Id, Name = row.Name, Category = row.Category,
                    Description = row.Description, Price = row.Price, ImageUrl = row.ImageUrl,
                    StockQuantity = row.StockQuantity
                });
            }
        }

        await db.SaveChangesAsync();
        await transaction.CommitAsync();
    }
}
