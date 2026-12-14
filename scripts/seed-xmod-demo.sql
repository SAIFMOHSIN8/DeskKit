-- SQL Server requires these session settings for writes to tables with filtered indexes.
SET ANSI_NULLS ON;
SET ANSI_PADDING ON;
SET ANSI_WARNINGS ON;
SET ARITHABORT ON;
SET CONCAT_NULL_YIELDS_NULL ON;
SET NUMERIC_ROUNDABORT OFF;
SET QUOTED_IDENTIFIER ON;
GO

SET NOCOUNT ON;
SET XACT_ABORT ON;

BEGIN TRANSACTION;

DECLARE @lockResult int;
EXEC @lockResult = sys.sp_getapplock
    @Resource = N'DeskKitXmodDemo', @LockMode = N'Exclusive',
    @LockOwner = N'Transaction', @LockTimeout = 30000;
IF @lockResult < 0 THROW 50010, 'Could not lock the XMOD demo data.', 1;

DECLARE @vendorId nvarchar(450), @vendorName nvarchar(80), @vendorCount int;
SELECT @vendorCount = COUNT(*), @vendorId = MAX(Id), @vendorName = MAX(StoreName)
FROM dbo.AspNetUsers
WHERE StoreName = N'XMOD';
IF @vendorCount <> 1 THROW 50011, 'The local DeskKit database must contain exactly one XMOD vendor.', 1;

-- Copy product details and bundled photos from the existing demo catalog.
DECLARE @inventory TABLE (
    Sequence int PRIMARY KEY,
    SourceSku nvarchar(40) NOT NULL UNIQUE,
    StartingStock int NOT NULL
);
INSERT @inventory (Sequence, SourceSku, StartingStock) VALUES
    (1,  N'ARC-FHD22',   28), (2,  N'PIX-FHD24W', 16),
    (3,  N'ARC-QHD27S',  30), (4,  N'PIX-GM27R',  14),
    (5,  N'ARC-UHD28',   12), (6,  N'PIX-CUR32',  18),
    (7,  N'ARC-PT15',    15), (8,  N'PIX-PT16',   20),
    (9,  N'KEYF-LP104',  36), (10, N'TAC-K96',    17),
    (11, N'KEYF-TKLC',    3), (12, N'TAC-TKLB',   14),
    (13, N'KEYF-K75G',   28), (14, N'TAC-K75W',   18),
    (15, N'KEYF-K65C',   17), (16, N'TAC-K65N',   21),
    (17, N'CUR-OFFB',     8), (18, N'CLICK-SLTB', 31),
    (19, N'FORM-ERGB',   24), (20, N'FORM-VERTW', 18),
    (21, N'CUR-BALLT',   16), (22, N'CLICK-GMW',  27),
    (23, N'CUR-HONEY',   24), (24, N'CLICK-HBACK',22),
    (25, N'WEV-FELT',    24), (26, N'WEV-GREEN',  21),
    (27, N'LIFT-FOLD',   16), (28, N'LIFT-BAM',   10),
    (29, N'LIFT-ARM1',   15), (30, N'LIFT-ARM2',  12),
    (31, N'PORT-HUB4',    0), (32, N'LINK-HUBETH',16),
    (33, N'CBL-BR100',   40), (34, N'CBL-SI60',   33),
    (35, N'PORT-CH30',   21), (36, N'LINK-CH65',  20);

IF EXISTS (
    SELECT 1 FROM @inventory AS fixture
    LEFT JOIN dbo.Products AS source ON source.Sku = fixture.SourceSku
    WHERE source.Id IS NULL
)
    THROW 50012, 'Rebuild DeskKit to load the expanded demo catalog before seeding XMOD.', 1;

IF EXISTS (
    SELECT 1 FROM @inventory AS fixture
    JOIN dbo.Products AS item ON item.Sku = N'XMOD-TEST-' + fixture.SourceSku
    WHERE item.VendorId <> @vendorId
)
    THROW 50013, 'An XMOD test SKU belongs to another vendor.', 1;

INSERT dbo.Products (Sku, VendorId, Category, Name, Description, Price, ImageUrl, IsHidden, StockQuantity)
SELECT N'XMOD-TEST-' + source.Sku, @vendorId, source.Category, source.Name, source.Description,
    source.Price, source.ImageUrl, 0, fixture.StartingStock
FROM @inventory AS fixture
JOIN dbo.Products AS source ON source.Sku = fixture.SourceSku
WHERE NOT EXISTS (
    SELECT 1 FROM dbo.Products AS item
    WHERE item.Sku = N'XMOD-TEST-' + source.Sku
);

DECLARE @marker nvarchar(80) = N'XMOD dashboard fixture v1';
DECLARE @seededOrders int = (
    SELECT COUNT(*) FROM dbo.Orders AS purchase
    WHERE purchase.Address = @marker AND EXISTS (
        SELECT 1 FROM dbo.OrderItems AS line
        WHERE line.OrderId = purchase.Id AND line.VendorId = @vendorId
    )
);
IF @seededOrders NOT IN (0, 30)
    THROW 50014, 'The XMOD sales fixture is incomplete. Inspect its existing orders before retrying.', 1;

IF @seededOrders = 0
BEGIN
    DECLARE @now datetimeoffset = SYSDATETIMEOFFSET();
    DECLARE @orders TABLE (
        Sequence int PRIMARY KEY,
        CustomerName nvarchar(100) NOT NULL UNIQUE,
        PlacedAt datetimeoffset NOT NULL,
        CancelledAt datetimeoffset NULL,
        ReadyForPickupAt datetimeoffset NULL
    );
    INSERT @orders
    SELECT fixture.Sequence, CONCAT(N'XMOD Test Customer ', fixture.Sequence),
        dates.PlacedAt,
        CASE WHEN fixture.Sequence % 10 = 0 THEN DATEADD(hour, 1, dates.PlacedAt) END,
        CASE WHEN fixture.Sequence % 10 <> 0 AND fixture.Sequence % 3 <> 1
            THEN DATEADD(hour, 2, dates.PlacedAt) END
    FROM @inventory AS fixture
    CROSS APPLY (VALUES (DATEADD(hour, -3 - 48 * (fixture.Sequence - 1), @now))) AS dates(PlacedAt)
    WHERE fixture.Sequence <= 30;

    DECLARE @lines TABLE (
        OrderSequence int NOT NULL,
        ProductId int NOT NULL,
        ProductName nvarchar(max) NOT NULL,
        Quantity int NOT NULL,
        UnitPrice decimal(12, 3) NOT NULL,
        PRIMARY KEY (OrderSequence, ProductId)
    );
    INSERT @lines
    SELECT purchase.Sequence, product.Id, product.Name, picks.Quantity, product.Price
    FROM @orders AS purchase
    CROSS APPLY (VALUES
        (purchase.Sequence, 1 + purchase.Sequence % 3),
        ((purchase.Sequence + 10) % 36 + 1, 1 + purchase.Sequence % 2)
    ) AS picks(ProductSequence, Quantity)
    JOIN @inventory AS fixture ON fixture.Sequence = picks.ProductSequence
    JOIN dbo.Products AS product ON product.Sku = N'XMOD-TEST-' + fixture.SourceSku
        AND product.VendorId = @vendorId;
    IF @@ROWCOUNT <> 60 THROW 50015, 'Not all XMOD fixture order lines could be created.', 1;

    DECLARE @demand TABLE (ProductId int PRIMARY KEY, Units int NOT NULL);
    INSERT @demand
    SELECT line.ProductId, SUM(line.Quantity)
    FROM @lines AS line
    JOIN @orders AS purchase ON purchase.Sequence = line.OrderSequence
    WHERE purchase.CancelledAt IS NULL
    GROUP BY line.ProductId;

    UPDATE product SET StockQuantity = product.StockQuantity - demand.Units
    FROM dbo.Products AS product
    JOIN @demand AS demand ON demand.ProductId = product.Id
    WHERE product.VendorId = @vendorId AND product.StockQuantity >= demand.Units;
    IF @@ROWCOUNT <> (SELECT COUNT(*) FROM @demand)
        THROW 50016, 'An XMOD fixture product has insufficient stock for the test sales.', 1;

    DECLARE @createdOrders TABLE (Id int PRIMARY KEY, CustomerName nvarchar(100) NOT NULL UNIQUE);
    INSERT dbo.Orders (CustomerName, Phone, Address, GovernorateId, WilayatId,
        Total, PlacedAt, CancelledAt, ThawaniReference, WhatsAppStage, WhatsAppArabic)
    OUTPUT inserted.Id, inserted.CustomerName INTO @createdOrders
    SELECT purchase.CustomerName, N'+96800000000', @marker, N'muscat', N'seeb',
        totals.Total, purchase.PlacedAt, purchase.CancelledAt, NULL, NULL, 0
    FROM @orders AS purchase
    CROSS APPLY (
        SELECT SUM(line.Quantity * line.UnitPrice) AS Total
        FROM @lines AS line WHERE line.OrderSequence = purchase.Sequence
    ) AS totals;

    INSERT dbo.OrderItems (OrderId, ProductId, ProductName, VendorId, VendorName,
        Quantity, UnitPrice, StockReserved, ReadyForPickupAt)
    SELECT created.Id, line.ProductId, line.ProductName, @vendorId, @vendorName,
        line.Quantity, line.UnitPrice,
        CASE WHEN purchase.CancelledAt IS NULL THEN 1 ELSE 0 END, purchase.ReadyForPickupAt
    FROM @lines AS line
    JOIN @orders AS purchase ON purchase.Sequence = line.OrderSequence
    JOIN @createdOrders AS created ON created.CustomerName = purchase.CustomerName;
END;

COMMIT TRANSACTION;

SELECT COUNT(*) AS XmodTestProducts
FROM dbo.Products
WHERE VendorId = @vendorId AND Sku LIKE N'XMOD-TEST-%';

SELECT COUNT(DISTINCT purchase.Id) AS XmodTestOrders,
    COUNT(DISTINCT CASE WHEN purchase.CancelledAt IS NULL THEN purchase.Id END) AS XmodTestSales,
    SUM(CASE WHEN purchase.CancelledAt IS NULL THEN line.Quantity ELSE 0 END) AS UnitsSold,
    SUM(CASE WHEN purchase.CancelledAt IS NULL THEN line.Quantity * line.UnitPrice ELSE 0 END) AS SalesOMR
FROM dbo.Orders AS purchase
JOIN dbo.OrderItems AS line ON line.OrderId = purchase.Id
WHERE purchase.Address = @marker AND line.VendorId = @vendorId;
