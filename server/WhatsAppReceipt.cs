using System.Globalization;
using QuestPDF.Fluent;
using QuestPDF.Helpers;
using QuestPDF.Infrastructure;

internal static class WhatsAppReceipt
{
    public static byte[] Create(Order order)
    {
        string Label(string english, string arabic) => order.WhatsAppArabic ? arabic : english;
        string Money(decimal amount) => $"OMR {amount.ToString("0.000", CultureInfo.InvariantCulture)}";

        return Document.Create(document =>
        {
            document.Page(page =>
            {
                page.Size(PageSizes.A4);
                page.Margin(36);
                page.DefaultTextStyle(style => style.FontFamily("DejaVu Sans").FontSize(10));
                var content = page.Content();
                if (order.WhatsAppArabic) content = content.ContentFromRightToLeft();

                content.Column(column =>
                {
                    column.Spacing(9);
                    column.Item().Text("DeskKit").FontSize(23).SemiBold();
                    column.Item().Text(Label("Order receipt", "إيصال الطلب")).FontSize(17).SemiBold();
                    column.Item().Text($"{Label("Order", "الطلب")} DK-{order.Id:D4}");
                    column.Item().Text($"{Label("Full name", "الاسم الكامل")} — {order.CustomerName}");
                    column.Item().Text($"{Label("Phone number", "رقم الهاتف")} — \u200E{order.Phone}\u200E");
                    if (OmanLocations.Find(order.GovernorateId, order.WilayatId) is { } location)
                    {
                        var governorate = Label(location.Governorate, location.GovernorateArabic);
                        var wilayat = Label(location.Wilayat, location.WilayatArabic);
                        column.Item().Text($"{Label("Delivery location", "موقع التوصيل")} — {wilayat} · {governorate}");
                    }
                    column.Item().Text(order.PaidAt.HasValue
                        ? Label("Paid online (test)", "مدفوع إلكترونيًا (تجريبي)")
                        : Label("Cash on delivery", "الدفع عند الاستلام"));
                    column.Item().PaddingVertical(4).LineHorizontal(1).LineColor(Colors.Grey.Lighten2);

                    column.Item().Table(table =>
                    {
                        table.ColumnsDefinition(columns =>
                        {
                            columns.RelativeColumn();
                            columns.ConstantColumn(65);
                            columns.ConstantColumn(105);
                        });
                        table.Header(header =>
                        {
                            header.Cell().Text(Label("Item", "الصنف")).SemiBold();
                            header.Cell().AlignCenter().Text(Label("Quantity", "الكمية")).SemiBold();
                            header.Cell().AlignRight().Text(Label("Amount", "المبلغ")).SemiBold();
                        });
                        foreach (var item in order.Items.OrderBy(line => line.Id))
                        {
                            table.Cell().PaddingVertical(4).Text($"{item.ProductName} — {item.VendorName}");
                            table.Cell().PaddingVertical(4).AlignCenter().Text(item.Quantity.ToString(CultureInfo.InvariantCulture));
                            table.Cell().PaddingVertical(4).AlignRight().ContentFromLeftToRight().Text(Money(item.Quantity * item.UnitPrice));
                        }
                    });

                    column.Item().PaddingVertical(4).LineHorizontal(1).LineColor(Colors.Grey.Lighten2);
                    var total = order.PaidAt.HasValue
                        ? Label("Total paid (test)", "إجمالي المبلغ المدفوع (تجريبي)")
                        : Label("Total due on delivery", "الإجمالي عند الاستلام");
                    column.Item().Text($"{total} — \u200E{Money(order.Total)}\u200E").SemiBold();
                });
            });
        }).GeneratePdf();
    }
}
