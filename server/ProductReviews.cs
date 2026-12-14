using System.Globalization;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;

public sealed class ProductReview
{
    public int Id { get; set; }
    public int ProductId { get; set; }
    public int OrderId { get; set; }
    public int Rating { get; set; }
    public string Comment { get; set; } = "";
    public DateTimeOffset PublishedAt { get; set; }
}

internal static class ProductReviews
{
    private const string InvalidOrder = "Use the order number and phone from a confirmed order for this product.";

    public static void MapEndpoints(RouteGroupBuilder api)
    {
        api.MapGet("/products/{id:int}/details", GetDetails);
        api.MapPost("/products/{id:int}/reviews", PostReview).RequireRateLimiting("product-review");
    }

    private static async Task<IResult> GetDetails(int id, StoreDb db, CancellationToken cancellationToken)
    {
        var visible = db.Products.AsNoTracking().Where(product => !product.IsHidden);
        var vendorId = await visible.Where(product => product.Id == id)
            .Select(product => product.VendorId).SingleOrDefaultAsync(cancellationToken);
        if (vendorId is null) return Results.NotFound();

        var relatedProductIds = await visible.Where(product => product.VendorId == vendorId && product.Id != id)
            .OrderBy(product => product.Id).Select(product => product.Id).ToListAsync(cancellationToken);
        var reviews = await db.ProductReviews.AsNoTracking().Where(review => review.ProductId == id)
            .OrderByDescending(review => review.Id).Take(30)
            .Select(review => new { review.Id, review.Rating, review.Comment, review.PublishedAt })
            .ToListAsync(cancellationToken);
        return Results.Ok(new { relatedProductIds, reviews });
    }

    private static async Task<IResult> PostReview(
        int id, ProductReviewInput input, StoreDb db, CancellationToken cancellationToken)
    {
        var comment = input.Comment?.Trim() ?? "";
        if (input.Rating is < 1 or > 5 || comment.Length is < 1 or > 1000)
            return Results.BadRequest(new { message = "Choose a rating and enter a review of up to 1,000 characters." });

        var orderNumber = input.OrderNumber?.Trim() ?? "";
        var phone = input.Phone?.Trim() ?? "";
        if (!orderNumber.StartsWith("DK-", StringComparison.OrdinalIgnoreCase)
            || !int.TryParse(orderNumber.AsSpan(3), NumberStyles.None, CultureInfo.InvariantCulture, out var orderId)
            || orderId <= 0 || !WhatsAppCheckout.IsOmanPhone(phone))
            return Results.BadRequest(new { message = InvalidOrder });

        var visible = await db.Products.AnyAsync(product => product.Id == id && !product.IsHidden, cancellationToken);
        if (!visible) return Results.NotFound();

        var purchased = await db.Orders.AnyAsync(order => order.Id == orderId && order.Phone == phone
            && order.CancelledAt == null && (order.ThawaniReference == null || order.PaidAt != null)
            && order.Items.Any(item => item.ProductId == id), cancellationToken);
        if (!purchased) return Results.BadRequest(new { message = InvalidOrder });

        var review = new ProductReview
        {
            ProductId = id, OrderId = orderId, Rating = input.Rating,
            Comment = comment, PublishedAt = DateTimeOffset.UtcNow
        };
        db.ProductReviews.Add(review);
        try
        {
            await db.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException exception) when (exception.InnerException is SqlException { Number: 2601 or 2627 })
        {
            return Results.Conflict(new { message = "A review already exists for this product on that order." });
        }
        return Results.Ok(new { review.Id, review.Rating, review.Comment, review.PublishedAt });
    }

    private sealed record ProductReviewInput(string? OrderNumber, string? Phone, int Rating, string? Comment);
}
