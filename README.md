# DeskKit

DeskKit is a multi-vendor marketplace demo. The React storefront supports English and Arabic, including right-to-left layouts. ASP.NET Core uses EF Core and SQL Server for vendor accounts, product listings and guest cash-on-delivery orders. Customers confirm with a phone number and receive an on-screen receipt with order details and the total due.

## Run in Docker

Start Docker Desktop. From the project directory, copy the example environment file.

```sh
cp .env.example .env
```

Set `MSSQL_SA_PASSWORD` in `.env` to a strong password with uppercase, lowercase, a number, and a symbol. To reuse an existing DeskKit SQL volume on the same computer, use the password that initialized that volume.

```sh
docker compose up --build -d
docker compose logs -f web
```

Open http://localhost:8080. The startup seeder loads 15 products from Afaq Electronics, X Power Gaming and Desk Corner into a new database. It inserts products by SKU and preserves existing rows. The container stores SQL data in a named volume.

The SQL Server image uses linux/amd64. On an Apple Silicon Mac, Docker runs the image under emulation. If the database cannot start, use the competition SQL Server or Azure SQL instance. Give the app a connection string for an empty DeskKit database with schema creation permission.

```sh
export DESKKIT_SQL_CONNECTION='Server=tcp:YOUR-SERVER,1433;Database=DeskKit;User Id=YOUR-USER;Password=YOUR-PASSWORD;Encrypt=True;TrustServerCertificate=False'
docker compose up --build --no-deps -d web
```

For a hosted deployment, build the Dockerfile, expose port 8080 and provide `ConnectionStrings__DeskKit` as a hosting secret. The app creates its tables on a new database and adds the photo table, listing visibility, and pickup status to an existing DeskKit database. The database account needs permission to make those schema changes on the first run. Orders, products, and uploaded photos persist in the same database.

## Demo

1. Open **Sell on DeskKit** and register a new vendor. Use a password with at least eight characters, uppercase, lowercase, a number, and a symbol.
2. In **My products**, publish a product with a name, category, description, and OMR price. Upload a JPG, PNG, or WebP image up to 5 MB, or enter an HTTPS image link.
3. Edit the price, duplicate the listing, or hide and relist it. A duplicate opens a filled-in form so you can review it before publishing.
4. Open the storefront in another browser session. Add an item from each of two sellers, select **Place order**, enter a phone number, and select **Confirm order**.
5. As a seller, open **Sales** and filter by date or product. Dates use Oman time. Each seller sees only their items from the order. **Order value** is the amount ordered for cash on delivery.
6. Open **My Orders** as each seller. Both sellers see the same order number with their own items and quantities. Mark one seller's part **Ready for pickup**, then check that the other seller's part is still **Preparing**.
7. Run the order report and compare the order number with the receipt.

```sh
sh show-order.sh           # All orders
sh show-order.sh DK-0001   # A single order
```
