using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

internal static class ProductListings
{
    private static SellerProduct Describe(Product product, string storeName) => new(
        product.Id, product.Sku, storeName, product.Category, product.Name, product.Description,
        product.Price, product.ImageUrl, product.IsHidden);

    public static async Task<IResult> Create(
        ProductInput input, HttpContext context, UserManager<Vendor> users, StoreDb db)
    {
        var vendor = await users.GetUserAsync(context.User);
        if (vendor is null) return Results.Unauthorized();

        var product = new Product { VendorId = vendor.Id, Sku = Guid.NewGuid().ToString("N") };
        if (input.CopyFromProductId is int sourceId)
        {
            var source = await OwnedProduct(db, vendor.Id, sourceId);
            if (source is null) return Missing();
            product.ImageUrl = source.ImageUrl;
        }

        var photo = input.Photo is null ? null : ProductPhotos.Read(input.Photo);
        if (input.Photo is not null && photo is null) return InvalidPhoto();
        if (!UpdateDetails(product, input, photo)) return InvalidDetails();
        if (photo is not null) db.ProductPhotos.Add(photo);

        db.Products.Add(product);
        await db.SaveChangesAsync();
        return Results.Ok(Describe(product, vendor.StoreName));
    }

    public static async Task<IResult> Edit(
        int id, ProductInput input, HttpContext context, UserManager<Vendor> users, StoreDb db)
    {
        var vendor = await users.GetUserAsync(context.User);
        if (vendor is null) return Results.Unauthorized();

        var product = await OwnedProduct(db, vendor.Id, id);
        if (product is null) return Missing();
        var photo = input.Photo is null ? null : ProductPhotos.Read(input.Photo);
        if (input.Photo is not null && photo is null) return InvalidPhoto();
        if (!UpdateDetails(product, input, photo)) return InvalidDetails();
        if (photo is not null) db.ProductPhotos.Add(photo);

        await db.SaveChangesAsync();
        return Results.Ok(Describe(product, vendor.StoreName));
    }

    public static async Task<IResult> SetVisibility(
        int id, ProductVisibility input, HttpContext context, UserManager<Vendor> users, StoreDb db)
    {
        var vendor = await users.GetUserAsync(context.User);
        if (vendor is null) return Results.Unauthorized();

        var product = await OwnedProduct(db, vendor.Id, id);
        if (product is null) return Missing();
        product.IsHidden = input.IsHidden;
        await db.SaveChangesAsync();
        return Results.Ok(Describe(product, vendor.StoreName));
    }

    private static Task<Product?> OwnedProduct(StoreDb db, string vendorId, int id) =>
        db.Products.SingleOrDefaultAsync(product => product.Id == id && product.VendorId == vendorId);

    private static bool UpdateDetails(Product product, ProductInput input, ProductPhoto? photo)
    {
        var name = input.Name?.Trim();
        var description = input.Description?.Trim();
        var imageUrl = input.ImageUrl?.Trim();
        if (string.IsNullOrWhiteSpace(name) || name.Length > 100
            || string.IsNullOrWhiteSpace(description) || description.Length > 500
            || input.Price is < 0.001m or > 99999m || decimal.Round(input.Price, 3) != input.Price
            || input.Category is not ("Monitors" or "Keyboards" or "Mice" or "Desk Accessories" or "Connectivity"))
        {
            return false;
        }

        if (photo is not null)
        {
            product.ImageUrl = $"/api/product-photos/{photo.Id:D}";
        }
        else if (!string.IsNullOrEmpty(imageUrl))
        {
            if (imageUrl.Length > 2048 || !Uri.TryCreate(imageUrl, UriKind.Absolute, out var uri)
                || uri.Scheme != Uri.UriSchemeHttps || string.IsNullOrEmpty(uri.Host))
            {
                return false;
            }

            product.ImageUrl = imageUrl;
        }

        if (string.IsNullOrWhiteSpace(product.ImageUrl)) return false;

        product.Name = name;
        product.Description = description;
        product.Category = input.Category;
        product.Price = input.Price;
        return true;
    }

    private static IResult InvalidDetails() => Results.BadRequest(new
    {
        message = "Enter product details, a price to three decimal places, and a photo or HTTPS image URL."
    });

    private static IResult InvalidPhoto() => Results.BadRequest(new
    {
        message = "Choose a JPG, PNG, or WebP image up to 5 MB."
    });

    private static IResult Missing() => Results.NotFound(new { message = "Product not found." });
}

internal sealed record ProductInput(
    string? Name, string? Category, string? Description, decimal Price, string? ImageUrl,
    int? CopyFromProductId = null, string? Photo = null);

internal sealed record ProductVisibility(bool IsHidden);
