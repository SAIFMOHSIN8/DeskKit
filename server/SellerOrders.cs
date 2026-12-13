using System.Data;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

internal static class SellerOrders
{
    private const int PageSize = 20;

    public static async Task<IResult> List(
        int? page, HttpContext context, UserManager<Vendor> users, StoreDb db,
        CancellationToken cancellationToken)
    {
        var seller = await users.GetUserAsync(context.User);
        if (seller is null) return Results.Unauthorized();

        var currentPage = page ?? 1;
        if (currentPage < 1 || currentPage > int.MaxValue / PageSize)
        {
            return Results.BadRequest(new { message = "Choose a valid order page." });
        }

        var sellerItems = db.OrderItems.AsNoTracking().Where(item => item.VendorId == seller.Id);
        var orderIds = sellerItems.Select(item => item.OrderId);
        var orders = await db.Orders.AsNoTracking()
            .Where(order => orderIds.Contains(order.Id)
                && (order.ThawaniReference == null || order.PaidAt != null))
            .OrderByDescending(order => order.PlacedAt).ThenByDescending(order => order.Id)
            .Skip((currentPage - 1) * PageSize).Take(PageSize + 1)
            .Select(order => new { order.Id, order.PlacedAt, Cancelled = order.CancelledAt != null })
            .ToListAsync(cancellationToken);

        var pageOrders = orders.Take(PageSize).ToList();
        var pageOrderIds = pageOrders.Select(order => order.Id).ToArray();
        var items = await sellerItems.Where(item => pageOrderIds.Contains(item.OrderId))
            .OrderBy(item => item.Id)
            .Select(item => new { item.Id, item.OrderId, item.ProductName, item.Quantity, item.ReadyForPickupAt })
            .ToListAsync(cancellationToken);
        var itemsByOrder = items.ToLookup(item => item.OrderId);

        return Results.Ok(new
        {
            hasNext = orders.Count > PageSize,
            orders = pageOrders.Select(order =>
            {
                var ownedItems = itemsByOrder[order.Id];
                return new
                {
                    order.Id,
                    orderNumber = $"DK-{order.Id:D4}",
                    order.PlacedAt,
                    order.Cancelled,
                    readyForPickup = ownedItems.All(item => item.ReadyForPickupAt.HasValue),
                    items = ownedItems.Select(item => new { item.Id, item.ProductName, item.Quantity }),
                };
            }),
        });
    }

    public static async Task<IResult> MarkReady(
        int id, HttpContext context, UserManager<Vendor> users, StoreDb db,
        CancellationToken cancellationToken)
    {
        var seller = await users.GetUserAsync(context.User);
        if (seller is null) return Results.Unauthorized();

        var sellerItems = db.OrderItems.Where(item => item.OrderId == id && item.VendorId == seller.Id);
        if (!await sellerItems.AnyAsync(cancellationToken)) return Results.NotFound(new { message = "Order not found." });

        // Hold the order's read lock through the vendor update so it cannot race cancellation.
        await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead, cancellationToken);
        var cancelled = await db.Orders.Where(order => order.Id == id
            && (order.ThawaniReference == null || order.PaidAt != null))
            .Select(order => (bool?)(order.CancelledAt != null)).SingleOrDefaultAsync(cancellationToken);
        if (cancelled is null) return Results.NotFound(new { message = "Order not found." });
        if (cancelled.Value) return Results.Conflict(new { message = "This order was cancelled." });

        DateTimeOffset? readyAt = DateTimeOffset.UtcNow;
        await sellerItems.Where(item => item.ReadyForPickupAt == null)
            .ExecuteUpdateAsync(setters => setters.SetProperty(item => item.ReadyForPickupAt, readyAt),
                cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return Results.NoContent();
    }
}
