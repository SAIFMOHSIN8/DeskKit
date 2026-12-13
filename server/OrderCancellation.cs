using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

internal static class OrderCancellation
{
    public static async Task<IResult> Cancel(
        int id, HttpContext context, UserManager<Vendor> users, IConfiguration configuration,
        StoreDb db, CancellationToken cancellationToken)
    {
        var operatorId = configuration["Orders:CancellationOperatorId"];
        var userId = users.GetUserId(context.User);
        if (string.IsNullOrWhiteSpace(operatorId) || !string.Equals(operatorId, userId, StringComparison.Ordinal))
        {
            return Results.StatusCode(StatusCodes.Status403Forbidden);
        }

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var cancelledAt = DateTimeOffset.UtcNow;
        var changed = await db.Orders.Where(order => order.Id == id && order.CancelledAt == null
                && order.ThawaniReference == null)
            .ExecuteUpdateAsync(setters => setters.SetProperty(order => order.CancelledAt, cancelledAt), cancellationToken);
        if (changed == 0)
        {
            var order = await db.Orders.AsNoTracking().SingleOrDefaultAsync(order => order.Id == id, cancellationToken);
            if (order is null) return Results.NotFound();
            if (order.CancelledAt.HasValue) return Results.NoContent();
            return Results.Conflict(new { message = "Online test orders are managed through the payment flow." });
        }

        if (!await RestoreStock(id, db, cancellationToken))
        {
            return Results.Conflict(new { message = "Could not restore the reserved stock. The order is still active." });
        }

        await transaction.CommitAsync(cancellationToken);
        return Results.NoContent();
    }

    // Call inside the order cancellation transaction.
    internal static async Task<bool> RestoreStock(int id, StoreDb db, CancellationToken cancellationToken)
    {
        var reservations = await db.OrderItems.AsNoTracking()
            .Where(item => item.OrderId == id && item.StockReserved).OrderBy(item => item.ProductId)
            .Select(item => new { item.ProductId, item.Quantity }).ToListAsync(cancellationToken);

        foreach (var line in reservations)
        {
            var restocked = await db.Products.Where(product => product.Id == line.ProductId
                    && product.StockQuantity <= int.MaxValue - line.Quantity)
                .ExecuteUpdateAsync(setters => setters.SetProperty(product => product.StockQuantity,
                    product => product.StockQuantity + line.Quantity), cancellationToken);
            if (restocked != 1) return false;
        }

        return true;
    }
}
