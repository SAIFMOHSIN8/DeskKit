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

Open http://localhost:8080. The startup seeder adds 30 listings across six demo vendors. It inserts missing products by SKU and fills unset demo stock quantities once. Listing edits, stock changes, and sold-out quantities survive restarts. The container stores SQL data in a named volume. See [demo catalog sources](shared/catalog-sources.md).

The SQL Server image uses linux/amd64. On an Apple Silicon Mac, Docker runs the image under emulation. If the database cannot start, use the competition SQL Server or Azure SQL instance. Give the app a connection string for an empty DeskKit database with schema creation permission.

```sh
export DESKKIT_SQL_CONNECTION='Server=tcp:YOUR-SERVER,1433;Database=DeskKit;User Id=YOUR-USER;Password=YOUR-PASSWORD;Encrypt=True;TrustServerCertificate=False'
docker compose up --build --no-deps -d web
```

For a hosted deployment, build the Dockerfile, expose port 8080 and provide `ConnectionStrings__DeskKit` as a hosting secret. The app creates its tables on a new database and adds the photo table, listing visibility, and pickup status to an existing DeskKit database. The database account needs permission to make those schema changes on the first run. Orders, products, and uploaded photos persist in the same database.

## Optional Google sign-in at checkout

1. In Google Cloud, configure the OAuth consent screen and create a **Web application** OAuth client. If your consent screen is in testing mode, add the Google account you will use as a test user.
2. Add `http://localhost:8080/signin-google` to **Authorized redirect URIs**. Use `localhost:8080` consistently when testing. For a hosted site, add its exact HTTPS URL ending in `/signin-google`. If using a reverse proxy, configure the app to recognize the original HTTPS scheme through a trusted proxy.
3. Set `DESKKIT_GOOGLE_CLIENT_ID` and `DESKKIT_GOOGLE_CLIENT_SECRET` in your local `.env`, then run `docker compose up --build -d web`. For a hosted app, set `Google__ClientId` and `Google__ClientSecret` as deployment secrets. Keep the secret out of Git.
4. Add an item to the cart and proceed to checkout. Test **Continue with Google** and **Continue as a guest**. Both paths ask for a phone number and support cash on delivery. Test that the cart survives the Google redirect and the order receipt still appears after confirmation.

Guest checkout works with these credentials left blank. Google signs customers into checkout using a separate browser session from seller sign-in. Only the Google account identifier is linked to a signed-in order. The database adds that optional field automatically when the app first starts.

## Optional Thawani test payments

1. Get your test secret key, publishable key, and test card from the [Thawani developer portal](https://thawani.om/developers).
2. Set `DESKKIT_THAWANI_UAT_SECRET_KEY` and `DESKKIT_THAWANI_UAT_PUBLISHABLE_KEY` in your local `.env`. The return origin defaults to `http://localhost:8080`. For a hosted test deployment, set `DESKKIT_THAWANI_RETURN_ORIGIN` to its HTTPS origin, with no path. If Thawani requires an HTTPS return URL, use an HTTPS test deployment or tunnel and open DeskKit at that same origin.
3. Rebuild with `docker compose up --build -d web`. In checkout, select **Pay online (test)** and complete payment with the Thawani test card. DeskKit retrieves the session from Thawani and verifies the amount and order reference before confirming the order.
4. Test both guest and Google checkout if Google is configured. Cancel one payment and check that the cart remains available. An unpaid, still-open session can be resumed through **Check your pending payment** in checkout. DeskKit checks pending sessions in the background and releases reserved stock when Thawani confirms cancellation or the unpaid session expires.

The online option appears only when both test keys and a valid return origin are configured. DeskKit only contacts Thawani's UAT host. Keep test keys out of Git. The order list and sales reports show online orders after payment has been verified.


## Optional WhatsApp confirmations and PDF receipts

1. Activate the [Twilio Sandbox for WhatsApp](https://www.twilio.com/docs/whatsapp/sandbox) and join it on the phone you plan to test with. Send a message to the Sandbox to open a 24-hour customer service window for the custom confirmation and PDF.
2. Set `DESKKIT_TWILIO_ACCOUNT_SID` and `DESKKIT_TWILIO_AUTH_TOKEN` in your local `.env`. Set `DESKKIT_TWILIO_MEDIA_ORIGIN` to the HTTPS origin where Twilio can reach the receipt route `/api/whatsapp/receipts/*`. The origin has no path. Use a test deployment or a proxy that exposes the receipt route. A localhost URL is unreachable from Twilio.
3. Rebuild with `docker compose up --build -d --wait web`. Check out with the sandbox-enrolled Oman phone number and select the WhatsApp checkbox. Expect an order confirmation followed by a separate PDF. Confirm the number and total match the receipt shown in DeskKit.
4. Test cash on delivery and a paid Thawani test order. Also try an order with the option unchecked and leave a Thawani order unpaid. These checks should produce neither message.

The option appears when all three settings are valid. The server sends messages in the background after the order is confirmed, using the checkout language. Twilio fetches the receipt through an order-specific URL that expires after one hour. Messaging errors may prevent the confirmation or attachment from arriving. They do not change the order. The worker retries HTTP 429 responses and avoids automatic resends after an uncertain network response.

Server-side PDFs use [QuestPDF](https://www.questpdf.com/license/community.html) under its Community License for this demo. Check eligibility before using it in another deployment.

## Stock and order cancellation

Vendors set a stock quantity when publishing a new or duplicated listing. Existing listings keep selling with an unconfirmed count until their vendor sets one. Confirming an order reserves stock for the listings that have a count.

Cancellation is an operations API. Set `DESKKIT_CANCELLATION_OPERATOR_ID` in local `.env` (or `Orders__CancellationOperatorId` on a hosted app) to the `dbo.AspNetUsers.Id` of the designated DeskKit operator account. With that account signed in through the seller login, use `PUT /api/operations/orders/{id}/cancel`, where `{id}` is the numeric order ID (`42` for `DK-0042`). It returns `204` on success and on retries of the same cancellation. It restores only stock reserved by the order. This endpoint is disabled by default, and there is no customer cancellation button.

Run `DESKKIT_STOCK_TEST_URL=http://localhost:8080 node --test tests/stock.test.mjs` against a disposable instance with a fresh SQL Server database. The test creates a vendor, products, and an order. To include cancellation, provide the signed-in test operator's cookie header through `DESKKIT_STOCK_TEST_OPERATOR_COOKIE`.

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
