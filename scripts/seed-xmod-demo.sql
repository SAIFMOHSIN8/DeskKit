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
    (11, N'KEYF-TKLC',    6), (12, N'TAC-TKLB',   14),
    (13, N'KEYF-K75G',   28), (14, N'TAC-K75W',   18),
    (15, N'KEYF-K65C',   17), (16, N'TAC-K65N',   21),
    (17, N'CUR-OFFB',     8), (18, N'CLICK-SLTB', 31),
    (19, N'FORM-ERGB',   24), (20, N'FORM-VERTW', 18),
    (21, N'CUR-BALLT',   16), (22, N'CLICK-GMW',  27),
    (23, N'CUR-HONEY',   24), (24, N'CLICK-HBACK',22),
    (25, N'WEV-FELT',    24), (26, N'WEV-GREEN',  21),
    (27, N'LIFT-FOLD',   16), (28, N'LIFT-BAM',   10),
    (29, N'LIFT-ARM1',   15), (30, N'LIFT-ARM2',  12),
    (31, N'PORT-HUB4',   29), (32, N'LINK-HUBETH',16),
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

COMMIT TRANSACTION;

SELECT COUNT(*) AS XmodTestProducts
FROM dbo.Products
WHERE VendorId = @vendorId AND Sku LIKE N'XMOD-TEST-%';
