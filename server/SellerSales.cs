using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

internal static class SellerSales
{
    private const int PageSize = 50;
    private const string OmanTimeZone = "Arabian Standard Time";
    private static readonly TimeSpan OmanOffset = TimeSpan.FromHours(4);

    public static async Task<IResult> List(
        DateOnly? from, DateOnly? through, int? productId, int? page, HttpContext context,
        UserManager<Vendor> users, StoreDb db, CancellationToken cancellationToken)
    {
        var vendorId = users.GetUserId(context.User);
        if (vendorId is null) return Results.Unauthorized();
        if (from > through || productId <= 0 || page is < 1 or > int.MaxValue / PageSize)
        {
            return Results.BadRequest(new { message = "Choose a valid date range and product." });
        }

        var sales = from item in db.OrderItems.AsNoTracking()
                    join order in db.Orders.AsNoTracking() on item.OrderId equals order.Id
                    where item.VendorId == vendorId && order.CancelledAt == null
                        && (order.ThawaniReference == null || order.PaidAt != null)
                    select new { item.Id, item.OrderId, item.ProductId, item.ProductName,
                        item.Quantity, item.UnitPrice, order.PlacedAt };

        if (from is DateOnly first && first != DateOnly.MinValue)
        {
            var start = StartOfDay(first);
            sales = sales.Where(line => line.PlacedAt >= start);
        }
        if (through is DateOnly last && last != DateOnly.MaxValue)
        {
            var end = StartOfDay(last.AddDays(1));
            sales = sales.Where(line => line.PlacedAt < end);
        }
        if (productId is int selectedProduct)
        {
            sales = sales.Where(line => line.ProductId == selectedProduct);
        }

        var totals = await sales.GroupBy(_ => 1).Select(group => new
        {
            LineCount = group.Count(),
            UnitsOrdered = group.Sum(line => (long)line.Quantity),
            OrderValue = group.Sum(line => line.Quantity * line.UnitPrice),
        }).SingleOrDefaultAsync(cancellationToken);
        var ordersReceived = await sales.Select(line => line.OrderId).Distinct().CountAsync(cancellationToken);
        var byProduct = await (
            from line in sales
            join product in db.Products.AsNoTracking().Where(row => row.VendorId == vendorId)
                on line.ProductId equals product.Id into products
            from product in products.DefaultIfEmpty()
            group line by new
            {
                line.ProductId,
                Name = product == null ? line.ProductName : product.Name,
                Category = product == null ? null : product.Category,
            } into productSales
            select new
            {
                productSales.Key.ProductId,
                productSales.Key.Name,
                productSales.Key.Category,
                UnitsOrdered = productSales.Sum(line => (long)line.Quantity),
                OrderValue = productSales.Sum(line => line.Quantity * line.UnitPrice),
            }
        ).ToListAsync(cancellationToken);
        var byCategory = byProduct.GroupBy(product => product.Category).Select(category => new
        {
            Category = category.Key,
            UnitsOrdered = category.Sum(product => product.UnitsOrdered),
            OrderValue = category.Sum(product => product.OrderValue),
        });
        var byMonth = await (
            from line in sales
            let localDate = EF.Functions.AtTimeZone(line.PlacedAt, OmanTimeZone)
            group line by new { localDate.Year, localDate.Month } into month
            orderby month.Key.Year, month.Key.Month
            select new
            {
                month.Key.Year,
                month.Key.Month,
                UnitsOrdered = month.Sum(line => (long)line.Quantity),
                OrderValue = month.Sum(line => line.Quantity * line.UnitPrice),
            }
        ).ToListAsync(cancellationToken);
        var currentPage = page ?? 1;

        var lines = await sales.OrderByDescending(line => line.PlacedAt).ThenByDescending(line => line.Id)
            .Skip((currentPage - 1) * PageSize).Take(PageSize).ToListAsync(cancellationToken);
        return Results.Ok(new
        {
            ordersReceived,
            unitsOrdered = totals?.UnitsOrdered ?? 0,
            orderValue = totals?.OrderValue ?? 0m,
            lineCount = totals?.LineCount ?? 0,
            pageSize = PageSize,
            byProduct,
            byCategory,
            byMonth,
            lines = lines.Select(line => new
            {
                line.Id,
                orderNumber = $"DK-{line.OrderId:D4}",
                line.PlacedAt,
                line.ProductName,
                line.Quantity,
                subtotal = line.Quantity * line.UnitPrice,
            }),
        });
    }

    private static DateTimeOffset StartOfDay(DateOnly date) => new(date.ToDateTime(TimeOnly.MinValue), OmanOffset);
}
