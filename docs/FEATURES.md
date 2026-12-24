# Features

How each part of the POS works. Pages are in this project; the rules and data are in pos-backend.

## POS checkout screen

Open **http://localhost:5173/pos** (cashiers go there automatically after login; managers use the
"Open POS" button). Made for a touch screen or a PC with a USB barcode scanner.

- **Full screen:** the window icon in the top bar (next to Big) hides the browser's tabs and address bar.
  Tap it again, or press Esc, to leave full screen. It is hidden on browsers that don't allow full screen.
- **Scan or search:** the scanner types the barcode and presses Enter. Type `3*8850000001` to add 3 at once.
  Tap a product tile, or filter by category.
- **Cart:** + / − buttons, tap the quantity for weights (e.g. 1.25 kg), line discount, whole-sale discount (amount or %).
- **Members:** F4, then phone or card number. Register new members on the spot. Use points as payment.
- **Pay with points per item:** with a member on the cart, a line whose product has points shows **Pay with N points**
  (N = the item's points × quantity, per size). Tap it: the line is paid with points and comes off the total
  (tap again to undo). Items with their own points earn those; the others earn by the amount paid. Points need a
  connection. The receipt says "Paid with N points" under the item.
- **Category tabs** show the category's icon (from the BROWN menu, or set on the Categories page), and its selected
  icon while the tab is chosen.
- **Payment:** cash with quick banknote buttons and change, KHQR, card, bank transfer, e-wallet, or split across several.
  Delivery partner orders are **paid by the partner** (see below).
- **Receipt:** in a store with network printers (Administration → Printers, printed by the store's **LOK Print**
  app), the receipt, cashier copy and kitchen tickets are sent to them after the sale: automatically when the store
  has **Print automatically after payment** on (Stores → the store), else when the cashier presses **Print**. Each
  **Print** press prints again. A cash sale opens the cash drawer if the receipt printer is set to. If LOK Print is
  offline the cashier sees "LOK Print is offline" and the slip prints when it is back. A slip with no network printer
  for it (e.g. a kitchen ticket with no kitchen printer) and stores without network printers print the old way:
  QZ Tray, else the browser's print window (80 mm).
- **Order tickets on Pay** (Stores → the store → Kitchen ticket → "Print the kitchen / bar tickets when the cashier
  presses Pay"): pressing **Pay** (or F9) prints each station's ticket (Bar, Kitchen…) before payment, so making
  starts while the customer pays. The ticket shows a short order code (e.g. #D619) and "Not paid yet". Pressing Pay
  again prints nothing new unless the order changed; then the whole order prints again marked "UPDATED ORDER".
  After payment only the receipt (and cashier copy) prints, with "Order ticket #D619" to match the ticket.
- **Hold / recall** a sale while serving the next customer. The cart survives a page reload.
- **Shifts:** the POS asks the cashier to open a shift with the opening cash before the first sale.
- Keys: **F9** pay, **F2** search, **F4** member, **Enter** on an empty search opens payment, **Enter** after a sale starts the next one.

### Customer display (second screen)

A screen facing the customer that follows the POS live:

- **Welcome screen** (store name in English and Khmer, clock, today's running promotions rotating)
- **Cart**: every item as it is scanned, promotions, discount, tax, member points, total and "You save …"
- **Payment**: the **KHQR code shown large** for the customer to scan, amount and countdown; split payments show what is still to pay
- **Thank you**: change to give back, points earned, receipt number; back to the welcome screen after 20 seconds

Setup (second monitor on the same PC):

1. Plug in the second monitor and set Windows to **Extend** the display.
2. In the POS press **Customer display** (top bar). On Chrome/Edge, allow "window management" when asked and
   the window opens on the other monitor; otherwise drag it there.
3. Click **Full screen** on the display. The POS top bar shows **Display on** while it is connected.

The two windows talk directly inside the browser (`BroadcastChannel`), so it needs no server and keeps working offline.
For a shop PC that starts straight into the display, you can use a shortcut such as:
`chrome --app=https://your-pos/display?store=<storeId> --window-position=1920,0 --start-fullscreen`
(the POS must be open in the same browser profile).

### Offline mode

If the internet drops, the POS keeps selling:

1. The store's whole product list is saved on the device (IndexedDB) and refreshed every 5 minutes
   (only the changes are downloaded).
2. Totals are calculated on the device with exactly the same rules as the server
   (checked against the server code on 20,000 random carts).
3. Offline sales get a temporary receipt number (`OFF-...`) and wait in a queue on the device.
   The top bar shows **"N to upload"**.
4. When the connection returns, they upload automatically. Each sale has a unique `clientRef`,
   so a sale is never recorded twice, even if the upload is retried.
5. The server accepts offline sales even when stock is short (the goods already left the store)
   and dates them at the time they really happened (up to 7 days back).

While offline you cannot look up members or use points; earning points still works when an already
selected member's sale uploads. If the server rejects an offline sale (for example a product was deleted),
it stays in the queue with the reason so a manager can retry or delete it.

The app itself also opens without internet (service worker), after it has been opened once online.
Service workers need **HTTPS** (or `localhost`), so serve the production build over HTTPS for tills.

### Delivery partner orders (Grab, foodpanda, Nham24…)

Orders that come in through a delivery app are rung up at the POS like a sale, at the partner's prices:

1. Press **Delivery** on the order-type bar, choose the partner and type the **partner's order number** (required;
   the same number cannot be used twice for one partner).
2. The cart, the product tiles and option prices switch to the partner's prices. A banner shows the partner and order
   number; **Walk-in** (or ✕ on the banner) goes back to a walk-in sale at the normal prices.
3. **Pay** opens on **"Paid by GRAB"**: the partner pays the shop later, so no money goes in the drawer. X/Z reports
   list it as "Paid by partner", outside the expected cash. A partner order cannot be split.
4. The receipt and the kitchen ticket show the partner and the order number. The sale is saved as a **Delivery** order.

Prices: **DP-P (the delivery partner price group, the same for every partner and store) → the store's walk-in
price**. DP-P is set on the product screen like any price group (see *Prices* below). Partner orders work offline too: the partner list and prices are in the POS's saved catalogue.
**BROWN member QR on the customer display**: the cashier taps **BROWN App** under the member area. The customer display shows a "Scan with BROWN App" QR with a 2-minute countdown (on the welcome screen too); the customer scans it in the BROWN app, BROWN's server tells the POS who they are, and within 2 seconds the member is on the sale with their member type, points and wallet money ("BROWN member … · 75 points · wallet $12.00 · STAFF"). A member BROWN had not sent before is created by the scan. Each code works once; Cancel stops it. With the customer display off, the till shows the QR itself. Customers shows a BROWN tag on members who came from the BROWN app.

**BROWN App orders** arrive by themselves (no cashier): on the barista screen they carry a brown "BROWN App #order" chip, and in Sales the BROWN tag with the order number and "BROWN App" as cashier. Moving the ticket on the barista screen tells the BROWN App (preparing, ready, collected). If the customer cancels in the app before the barista starts, the ticket leaves the screen and the sale is voided by itself.

**BROWN checkouts** (Selling → BROWN checkouts): every checkout the BROWN App priced, for the stores you can see. Four counts at the top (checkouts, ordered with the % of finished ones that were ordered, never ordered with their value, open now), then the list: order number, time, store, service, member type and card (last 4 digits only), items, amount to pay and status (Open: can still be ordered, Expired: never ordered, Ordered: with its receipt). Filter by status, dates or order number. Click a row for the lines, discounts and totals BROWN was shown; **Open sale** goes to the receipt. Never-ordered checkouts are kept 30 days.

Held carts keep the partner. The Held list has tabs: All, Dine-in, Takeaway, Delivery partner and App pickup (BROWN App online orders).

No promotions, coupons or member points on partner orders (the partner sets the price): choosing **Delivery** removes
a member, coupon or points already on the cart, and **Add member** / **F4** are not offered. The server applies the
same rule. Manual discounts follow the usual cashier limits.

**Which partners and which products.**
- Each store picks the delivery partners it sells on (**Stores** page → a store → **Delivery partners**, super
  admins and admins allowed "stores"). The store cards show them. A till only offers its store's partners; a store
  with none ticked has no **Delivery** button. A new store starts with every active partner (or those of the store it
  copies); a new partner starts on every active store.
- A product can be **not sold** on a partner in a store group: tick products on the Products list and use
  **Delivery partner** (one group, or every group with a store on that partner). On that partner's orders the product
  is hidden from the grid and refused if scanned; walk-in and the other partners still sell it. Switching a cart that holds it to that partner is refused until it
  is removed. This is the permanent menu setting; **Delivery sold out** stays the quick switch for today.

**At the till (delivery partners).**
- **Same order number twice**: refused when the cashier confirms the order number, not at payment. Offline, the till
  checks its own sales waiting to upload and the partner orders it made in the last 3 days.
- **Find** (top bar): type a receipt number or the partner's order number (e.g. from a complaint) to open the sale,
  reprint it or refund it. **Sales** also searches by partner order number.
- **Delivery sold out** (top bar): products not offered on partner orders in this store, kept for walk-in customers.
  On a partner order their tiles say "Not for delivery" and cannot be added. Any staff member can switch it; it stays
  until switched back (remember to switch it in the partner's app too).
- **Riders** (café mode stores): partner orders on the barista screen are marked with the partner and order number;
  **Ready for rider** puts them in Ready with "Waiting for the Grab rider · 4m", and **Rider picked up** closes them.
  The till's **Riders waiting** button lists them and can mark one picked up.
- **X and Z reports** have a *Delivery partners* section: orders and amount per partner (and its refunds), to check
  against each partner's tablet before closing.

**Settling with the partner (head office).** Each partner has a **commission %**: the share of what it pays for an
order (total incl. tax, after refunds) that it keeps. Each order keeps the % it was made with. The partner pays head
office for all stores together, so the **Delivery partners** page shows one **balance due** per partner (owes −
commission − payouts) and a total for all partners. **Payouts** records money received (amount, date, bank or
settlement reference, note) and lists past payouts. The Reports card shows the commission and net due per store, to
check against the partner's statement.

## Café mode (coffee shops)

Turn on **Café mode** for a store (Stores page). Then:

- **Drink options** (Catalogue → Drink options): groups like *Size* (Small / Medium +0.50 / Large +1.00),
  *Sugar* (0–100%), *Ice*, *Milk* (Oat +0.60), *Extras* (up to 3). Each group is required or optional, choose-one or
  choose-several, with a default. Each group has a **type**, and the page shows them in three sections:
  - **Size**: the drink's size (only one size group); its prices are set per price group.
  - **Modifier · no price**: how the drink is made (sugar, ice). It has no price box and never changes the price.
  - **Add-on · extra charge**: extras the customer pays for (milk, extra shot, syrup).

  At the till the options show in that order, with an **Add-ons · extra charge** heading. The Reports page shows each
  group's type and the number of add-ons sold with the extra charged. Attach groups to drinks on the Products page (also a photo URL for the POS tile).
- **POS**: tapping or scanning a drink opens its options with the price; add a note for the barista ("very hot").
  Choose **Takeaway** or **Dine-in** (+ table number). The server checks the options (required groups, limits,
  options that belong to the drink) and prices them, so totals always match.
- Every order gets a daily **queue number** (A001, A002… restarting each day in `REPORT_TIMEZONE`), printed big on
  the receipt and shown on the customer display.
- **Barista screen** (`/kitchen`, or *Barista screen* in the menu): New → Preparing → Ready → Picked up (delivery
  partner orders: Ready for rider → Rider picked up, with the time the rider has been awaited), with options,
  notes, table, minutes waiting (amber after 5, red after 10) and a beep for new orders. Updates every 3 seconds.
- **Pickup board** (`/board?store=PP01`): put it on a TV. Shows *Preparing* and *Ready – please collect* numbers.
  It needs no login and shows only queue numbers.

Offline café sales are kept on the till and reach the barista screen when they upload, so keep the café
connected (the barista screen itself needs the server).

### Online ordering (order ahead and table QR)

Turn on **Online ordering** for the store (Stores page) and **Sell online** for products (Products page).

- **Order page**: `https://your-pos/order/PP01` (pickup). **Table QR codes**: Stores → the store → *Print table QR codes*
  prints a sheet with one QR per table (`/order/PP01?table=5`) plus an order-ahead QR.
- Customers choose drinks and options on their phone; **prices come from the server** (same options, promotions,
  coupons and tax as the POS). A phone number of a loyalty member earns points.
- **KHQR now**: the phone shows the KHQR (and can save it to pay from the same phone). In Bakong mode the payment is
  detected automatically; in manual mode the cashier presses **Online → Payment received**. Then the order goes to the
  barista screen with its queue number. Unpaid KHQR orders expire with the QR (5 minutes by default).
- **Pay at counter**: the order waits in **Online** on the POS; *Take payment* loads it into the cart.
- The customer's **status page** updates live: waiting for payment → order number → preparing → **Ready**
  (the phone vibrates). It never shows other customers' data; links are secret tokens.

Public endpoints (`/api/v1/public/...`) need no login and are rate-limited per IP (10 orders per minute).

### Member app (points, wallet, history, order ahead)

Customers open **`https://your-pos/m`** on their phone (add it to the home screen like an app).

- **Login with phone number + 6-digit code.** A new number becomes a member (asks for a name); an existing customer
  with that phone number gets their points and history. Phone numbers are stored in one format
  (`+855 12 345 678` = `012 345 678` = `012345678`), so staff can type them any way.
- **Home**: points and what they are worth, **member QR** (the cashier scans it in the POS search box to link the member),
  **wallet cards** with balance, a *Pay* QR (the cashier still asks for the card PIN) and the card history,
  and orders in progress with their queue number.
- **Order ahead** with the account: no name or phone to type, **use points** to pay part of the order, and
  **pay from the wallet** right away (no PIN: the member is logged in with a code sent to their phone). KHQR and pay at
  counter work too. Pay-at-counter orders load into the POS with the member and the chosen points.
- **History**: every receipt linked to the member, in store or online, with points earned and used, and **Order this again**.
- **Me**: name and email, log out, and *log out on all phones* (for a lost phone).
- The customer list shows an **app** tag for members who use the app.

**Sending the codes.** `MEMBER_OTP_MODE=dev` (default outside production) shows the code on the login page, for testing.
In production set `MEMBER_OTP_MODE=webhook` and `MEMBER_OTP_WEBHOOK_URL`: for each code the API POSTs
`{ "phone", "code", "message", "expiresInMinutes" }` (with `Authorization: Bearer MEMBER_OTP_WEBHOOK_SECRET` if set)
to your SMS gateway or a small script that sends the SMS. Limits: one code per number every 45 seconds, 5 per hour,
5 wrong tries per code, codes expire after 5 minutes. Member tokens are signed with their own secret and never work on
staff endpoints.

### Recipes and ingredient stock

- **Ingredients** are products marked *Ingredient* (Products → New ingredient): coffee beans (g), milk (ml), oat milk,
  syrups, cups and lids (pcs)… They have stock per store, purchase orders, transfers and low-stock alerts like any
  product, but are never sold at the POS. Cost is per unit; the *pack* helper works it out (1000 ml for $1.60 = $0.0016/ml).
- **Recipes** (Catalogue → Recipes): what one drink uses, e.g. Latte = 18 g beans + 200 ml milk + 15 ml syrup + 12oz cup + lid.
  The list shows each drink's cost and margin.
- **Options change recipes**, once for every drink that offers them:
  *Scale* (Large +30% of everything except pieces; Sugar 50% = −50% syrup), *Replace* (Oat milk replaces fresh milk;
  Large swaps the 12oz cup for a 16oz cup), *Add* (Extra shot +9 g beans). Order: base → scale → replace → add.
  *Try it* on the recipe page shows usage and cost for any combination.
- **Every sale** takes the ingredients out of stock (stock history shows *Recipe*), in the same transaction as the sale.
  A missing ingredient never blocks a sale: stock may go below zero and shows as low.
- The **real cost per cup** is saved on each sale line, so **profit reports** are right for drinks.
  **Reports → Ingredients used** shows what each store used and what it cost.
- Refunded drinks do not put ingredients back (the drink was already made).

### Bakery production (croissants, muffins, cakes)

- On the Products page turn on **Made here (bakery)**, set **pieces per batch** (e.g. 24) and **fresh for (hours)**.
  On the Recipes page give it a **batch recipe** (1 batch = 1000 g flour, 600 g butter, 2 eggs…). The cost per piece is
  batch cost ÷ pieces.
- **Catalogue → Bakery production → Today's baking** suggests how much to bake: the average sold on the same weekday
  over the last 4 weeks + 10%, minus pieces that are still fresh and batches already planned, rounded up to whole batches.
- **Bake**: "Already out of the oven" puts the pieces in stock at once; otherwise the batch is *planned* and the baker
  presses **Done** with the number of good pieces. Baking takes the ingredients out of stock (scaled to the pieces made),
  saves the **real cost per piece** on the batch and as the product's cost (so profit reports are right), and the
  batch sheet shows what was used. Selling a croissant takes a croissant from stock, not flour.
- **End of day** shows, per item, what is **expired** (pieces are counted as selling oldest first, so anything beyond the
  still-fresh batches is old; stock that was never baked through this page counts as old), what expires tonight and what
  is still good tomorrow. Adjust the numbers and **Write off**.
- **Record waste** writes off anything (a dropped cake, spilled milk, a burnt batch) with a reason.
- **Reports → Bakery production and waste**: made, sold, wasted, **waste %**, cost made and cost wasted per item,
  and waste cost by reason. Cashiers can bake and record waste in their own store; reports are for managers.
- A central kitchen can bake in its own store and send pieces to branches with **Transfers**.

## Wallet cards (store e-wallet)

Customers keep money on a store card and pay with it in any store. Points stay on the customer.

| | |
|---|---|
| **Card number** | 16 digits with a check digit (like bank cards), printed as a barcode. Starts with `WALLET_CARD_PREFIX` (default `8899`). |
| **Serial number** | Printed on the back. Needed to activate a card or move a balance to it, so a card cannot be used just by reading its number. |
| **Balance** | Money on the card. Every change is written to the card's history (top-up, payment, refund, adjustment, transfer). |
| **PIN** | Optional 4–6 digits asked when paying. 5 wrong PINs block the card. Cashiers can set a first PIN; changing one needs a manager. |

How to use it:

1. **Super admin → Wallet cards → Generate cards** downloads a CSV of card numbers and serials for the card printer
   (or register cards already printed by your supplier through `POST /wallet/cards` with `cards: [...]`).
2. **Activate** at the POS: scan an unused card → enter the serial and the customer's name → the top-up window opens.
3. **Top up** at the POS (**Top up** button): cash, KHQR, card or bank transfer. Cash top-ups are added to the
   shift's expected cash. A retried top-up is never counted twice.
4. **Pay**: scan the card (the member and balance appear), press Pay → **Wallet card** → customer types the PIN.
   If the balance is not enough, the rest can be paid by another method.
5. **Refunds** of a wallet sale can go back to the card (refund method *Wallet card*).
6. Managers can **block / unblock**, **adjust** with a reason, change the PIN, and **replace a lost card**
   (customer, balance and PIN move to a new card; the old one is closed).

The balance is taken off with one locked database update, so the same card used at two tills at once can never go
below zero. Wallet payments need a connection (the POS refuses them offline).
**Reports → Wallet cards** shows how much money customers hold on their cards: that is money the business owes them.

## Member types (STAFF, GSTAFF, ISI, GISI…)

Each member can have one **member type** (Customers → Member types lists them; STAFF, GSTAFF, ISI and GISI to start with).
Promotions, coupons and gift voucher batches have **For member types**: leave it empty for everyone, or pick types so
only those members get the deal.

- **Setting a member's type:** store managers in Customers (edit a member), or **Import member types** with an Excel or
  CSV file (column A phone or card number, column B type code; there is a template). Cashiers cannot set it. The BROWN
  App can also send it with an order.
- **On the till:** the member shows a type tag (e.g. STAFF). A STAFF promotion appears on the lines only after the STAFF
  member is added (online or offline). A coupon or gift voucher for other types is refused with "only for … members".
- A switched-off type gives no deals; a type in use cannot be deleted.

## Coupons and gift vouchers

The cashier scans or types any code in the POS search box. The POS works out whether it is a product, a
**wallet card**, a **gift voucher** or a **coupon** (`GET /codes/lookup`).

**Coupons** (Marketing → Coupons) are discount codes:

- **% off** (with an optional maximum) or **amount off** the whole sale, with a **minimum spend**.
- **One shared code** (e.g. `SAVE10`) or **unique single-use codes** generated in bulk (e.g. `NOV-7KQ2M9XP`) and
  downloaded as CSV for SMS, flyers or printing.
- Limits: dates, stores, **total uses**, **uses per customer**, **members only**.
- The discount is calculated on the sale after promotions and before tax, by the same file on the server and the POS
  (`pos-backend src/coupons/calc.ts`). Uses are counted inside the sale's database transaction, so a single-use code
  cannot be used twice even at two tills at the same moment.

**Gift vouchers** (Marketing → Gift vouchers) are prepaid codes (`GV...`) used as payment:

- **Sold vouchers**: printed in a batch, inactive until the cashier **sells** one at the POS (scan it → choose how the
  customer pays). Cash from voucher sales counts in the shift's expected cash.
- **Free vouchers**: promotional, usable straight away.
- Pay with **Voucher** in the payment window. What is not spent stays on the voucher; no change is given.
  Expiry dates are enforced and managers can void a voucher. Refunds can go back to the voucher.

Coupons and vouchers need a connection (they are refused offline).
**Reports** show the discount given per coupon campaign and the value of unspent sold vouchers (money you owe).

## Purchasing

**Suppliers** (shared by all stores) and **purchase orders** per store:

1. Create a draft order, or press **"Reorder low stock"** to pre-fill it with every product at or below its
   reorder level (suggested quantity = enough to reach twice the reorder level).
2. **Mark as ordered** when it is sent to the supplier (print it from the order page).
3. **Receive delivery** when goods arrive: all at once or in several deliveries. Enter the supplier invoice number
   and the real invoice cost. Stock goes up, the order becomes *Partially received* / *Received*,
   and the products' cost price is updated (so profit reports stay right).

Integrations can do the same with an API key that has `purchasing:read` / `purchasing:write`.

## Promotions

Super admins create promotions on the **Promotions** page. They apply automatically at the POS and on the server:

| Type | Example |
|---|---|
| Percent off | Drinks 10% off |
| Amount off each unit | $0.20 off each soap |
| Buy X get Y free | Buy 2 noodles, get 1 free (same product, whole units) |

Each promotion targets **all products**, chosen **categories** and/or **products**, and can be limited to
**stores**, a **start/end date**, **days of the week** and **hours** (happy hour, e.g. 17:00–19:00 or 22:00–02:00).
Times use `REPORT_TIMEZONE`. Every item gets the single best deal (priority breaks ties).
**Sold on** chooses where it applies: **POS tills** (the tills and the store's own online orders), **BROWN App**
(checkout prices and orders from the BROWN App), or both. New promotions start as POS tills only, and the list has a
Sold on column. A promotion must be sold somewhere.
The receipt shows the promotion and the **Reports** page shows how much each promotion gave away.

The rules live in one file, `pos-backend src/promotions/engine.ts`, which **both the API and the POS import**,
so prices are identical online and offline.

## KHQR payments (Bakong)

1. On **Stores**, enter the store's **Bakong account ID** (e.g. `myshop@aclb`), the name customers see, city and bank.
   Merchant accounts also enter their merchant ID.
2. At the POS, choose **KHQR → Show KHQR**. A dynamic KHQR for the exact amount appears (valid 5 minutes,
   `KHQR_EXPIRY_MINUTES`). The customer scans it with any Cambodian banking app.
3. Confirmation:
   - `KHQR_MODE=manual` (default): the cashier checks the money arrived and presses **"Customer has paid"**.
   - `KHQR_MODE=bakong` + `BAKONG_TOKEN`: the API asks the Bakong Open API (`/v1/check_transaction_by_md5`)
     every few seconds and the sale completes by itself. The amount and currency are checked.
     Get a token at https://api-bakong.nbc.gov.kh. Managers can still confirm by hand if the API is down.
4. A QR can pay for one sale only, and only after it is paid.

The KHQR payload follows the official NBC `bakong-khqr` SDK; the tests check our generator produces exactly the
same strings as the SDK's own test cases.

## Admin web app

Log in at http://localhost:5173. The menu adapts to the user's role, and the store picker in the top bar
chooses which store you are working in. When stores are in zones, the picker lists them under their zone
(e.g. **Zone 21**: PP01, PP02, PP03, PP04), with the stores in no zone last, and has a search box from 7 stores.

**Menu search:** the box under the logo filters the menu by page name, section or keyword (e.g. `grab` finds
Delivery partners, `staff` finds Users). **Enter** opens the first match, **Esc** clears it, and **/** anywhere outside
a text box jumps to it. The logo bar and search stay at the top and the copyright line at the bottom while the menu
scrolls.

**Icons only:** on a computer, the **☰** button in the top bar switches the sidebar between icons with names and a
narrow rail of icons only (remembered on that browser). In the rail, hovering an icon shows the page name, and the
search icon (or **/**) opens the full sidebar with the search box ready. On a phone, **☰** still slides in the full
menu. Test: `npm run test:nav-search`.

**Motion:** each page rises in softly when you open it or switch store; the open page's tab slides into place with a
small icon pop; menu items light up and nudge right on hover; the sidebar glides between full and icons only, with the
names fading in; search results fade in as you type. Everything stays still when the computer is set to reduce motion.

| Page | What you can do | Who |
|---|---|---|
| Dashboard | Today vs yesterday, 30-day sales chart, top products, low stock, my shift | everyone (charts: managers) |
| Reports | Sales by day/week/month/store, profit, top products, payment methods, cashiers, delivery partners, loyalty, stock value, CSV export | managers |
| Sales | Search receipts, filter by delivery partner, view and print a receipt, refund items, void a sale from today. **Export Excel**: every sale matching the filters (at most 10,000) as Summary (per day and store, by payment method), Sales and Items sheets | everyone (cashiers refund / void with a manager PIN) |
| Shifts | Open and close a cash drawer shift, see expected vs counted cash | everyone |
| Customers | Members, points balance, purchase and points history, adjust points; member type, Type column and filter, Import member types (Excel or CSV) | everyone (adjust, type, import: managers) |
| Member types | STAFF, GSTAFF, ISI, GISI and your own types: add, rename, switch off, delete when unused; members per type | super admin, admins with marketing |
| Products | Catalogue with the price in the selected store, margin and stock; prices by price group; bulk and scheduled price changes. **Sync from BROWN** (super admin): pick a price group, paste BROWN's list_item_menu_full response, preview new products and price changes (now → new), then sync; the prices go into that price group and its stores sell the items | everyone (edit: super admin; prices: also admins with the pricing permission) |
| Categories | Category tree, tab icons (icon + selected icon) | super admin |
| Inventory | Stock levels, low-stock filter, receive goods, adjust stock, reorder level, stock history (the store's price is shown, set by its store group) | managers |
| Transfers | Send stock to another store, receive or cancel | managers |
| Users | Staff accounts, roles and store assignment; zones for store managers; generate users per store; Excel export | managers (cashiers only) / super admin |
| Stores | Branches, tax rate, currency. **Sync stores** reads BROWN's store list (dev_kid, username, data_encryption, action), previews each outlet as New / Changed / Same / Problem, and creates or updates the ticked ones: idoutlet = BROWN id, bc_outlet_no = code, zone_id N = Zone N, status 3 = open. | super admin |
| Zones | Stores grouped by area (zone name, member stores, the zone's managers) | super admin, admins with the stores permission |
| Printers | Network receipt and kitchen printers per store by IP: port, paper 58/80 mm, receipts / kitchen stations, cash drawer, copies, on/off. Each store card shows its LOK Print app (online / offline, Connect with a 6-digit code, Unlink); each printer shows Reachable / the error and last print, with Test print; the list button shows the store's print jobs with Print again | store managers (their stores), admins |
| Price groups | Price lists: walk-in ones store groups select (shared), ALL-P, DP-P (delivery partners), BROWN APP (app orders) | super admin, admins with the pricing permission |
| Store groups | Stores that sell at the same price group (code, name, the price group it selects, member stores) | super admin, admins with the pricing permission |
| Delivery partners | Grab, foodpanda… (code, name, on/off, order, commission %), balance due per partner, payouts | super admin, admins with the pricing permission |
| Integrations | API keys and webhooks with delivery log, test and retry. A key with `brown:orders` lets the BROWN App send its paid orders (see the backend README, BROWN App orders); webhook `order.status` tells BROWN when an order is preparing, ready or collected | super admin |

### Users: generate and export

- **Generate users** (super admin, or admins with the Users permission): pick stores (all to start), an email domain
  (empty = your own) and one password for managers and one for cashiers. Every chosen store gets
  **1 store manager + 2 cashiers**, e.g. `b001.manager1@…`, `b001.cashier1@…`, `b001.cashier2@…`. Each click makes new
  accounts, numbered after the ones that exist. An Excel file with each new login and its password downloads by
  itself; **Download again** works until the window is closed, then the passwords are forgotten.
- **Export Excel**: every user that matches the search, role and store filters (name, email, phone, role, stores,
  store names, zones, active, last login, created). No passwords.
- Test: `npm run test:generate-users`.

### Product window

The **New / Edit product** popup keeps the basics on one screen: SKU, barcode, names, category, unit, cost, selling price,
description, the stores it is sold in, and the switches. The long parts are cards at the bottom; each opens its own popup
on top:

| Card | Popup | Saved |
|---|---|---|
| Prices by price group | the price group / size price table (walk-in price groups, ALL-P, DP-P, BROWN APP); the card shows "changed" until saved | with the product's **Save** (press **Done** to go back) |
| Drink options | which option sets (size, sugar, milk…) the drink offers | with the product's **Save** |
| Photo | upload, replace or remove the photo | with the product's **Save** |

Ingredients show no cards.

### Prices

Prices are only set on **price groups**: never per store, store group or delivery partner. Each product has a
**normal price**, and the product screen's price table has one row per price group (for products with sizes, one
column per size):

- **walk-in price groups** (e.g. `AIRPORT-P`): the price in every store whose store group selects it. Several store
  groups can select the same one (Store groups page). Empty = ALL-P's price.
- **ALL-P** (All stores): stores whose store group selects no price group (or with no store group), and every product
  missing in the selected price group. Empty = the normal price.
- **DP-P** (Delivery partners): every delivery partner order, the same for every partner, in every store that sells
  on the partner. Empty = the store's walk-in price.
- **BROWN APP**: every BROWN App / online order in every store. Empty = the store's walk-in price.

There are no separate Dine-in / Take-away prices: both sell at the walk-in price.

**Change prices** (select products → bulk) raises or lowers prices by % or $, or sets them, for all price groups (and
the normal price) or one price group (choose DP-P for delivery partner prices), now or at a set time (**Scheduled
price changes**).
**Price groups** (Pricing → Price groups) lists the price lists: code, name, the store groups selecting it and their
stores, and how many prices it has. Create, rename or delete walk-in price groups (deleting one sends its store
groups to ALL-P). ALL-P, DP-P and BROWN APP are always there and cannot be deleted.
**Store groups**: each group selects its price group (None = ALL-P). When a store joins a group, the page lists the
products whose price changes in that store; the store takes the group's prices.

### Zones

A zone is a name on each store that groups stores by area, e.g. **Zone 21** with 4 stores. There is no separate
zone list: a zone exists while a store has it. On the **Zones** page you create a zone by typing its name and
picking its stores (a store is in one zone only; picking one from another zone moves it), rename it (its stores and
managers follow), and add or take out a store from the zone's card. The same name in other capitals ("zone 21") is
the same zone. In **Users**, a store manager gets a **Zones** field: the manager then opens every store in those
zones, and stores added to them later, and picks one in the top bar. Stores given one by one still work too.
A manager's PIN approves discounts, refunds and voids in all of those stores. Zones don't change prices; that is
the store group.

For production, build it with `npm run build:web` and serve `dist` with Nginx,
forwarding `/api` to the API server. All routes should fall back to `index.html`.

## Cash drawer: cash in / out, X and Z reports

- **Cash in / out** (POS top bar): money put into the drawer (extra float, change from the bank) or taken out
  (supplier paid in cash, bank drop), in dollars or riel, always with a reason. Cashier **cash-outs need a manager
  PIN** (store setting *Cashier cash-outs need a manager PIN*); the PIN approves that amount only. You cannot take out
  more than the drawer should hold. The shift's expected dollar and riel drawers include these moves.
- **X report** (POS top bar, or Shifts → a shift): the shift so far — sales, gross, promotions, coupons, manual
  discounts, tax, points, net, refunds and voids, payments by method (riel cash with the riel amount), wallet top-ups,
  vouchers sold, orders per delivery partner, every cash in / out with who approved it, the dollar and riel drawer,
  top items and sales by hour.
  It changes nothing and can be printed any time (80 mm).
- **Z report** (Selling → End of day (Z), managers): closes a store's business day. Every shift opened that day must
  be closed first. The Z gets the next number for the store (**PP01-Z0001**, …), the figures are saved and never
  change, and the day cannot be closed twice. It adds each shift's expected, counted and over / short, and sales by
  cashier. *Preview* shows the figures before closing; past Z reports can be reprinted from the list.

## Khmer interface (ខ្មែរ)

- The **ខ្មែរ / EN** button (login page, top bar, POS, online order page, member app) switches the language. The
  choice is kept on the device; a phone set to Khmer starts in Khmer. The customer display follows the POS.
- **Khmer names for products and categories** (Products / Categories: *Khmer name*) are shown on the POS, the online
  menu, the customer display, member history and receipts when the screen is in Khmer. The receipt keeps the Khmer
  name of the time of sale.
- All Khmer text is in **one file**: `src/i18n/km.ts` (English text → Khmer). Anything not in the file stays
  in English, so you can add or correct wording without touching the screens. Please have a native speaker review it.
  The POS, payment, receipts, customer display, online ordering, member app, menu, login, shifts and the most used
  admin text are translated; long admin help texts and messages from the server are still English.
- Font: Kantumruy Pro (Google Fonts), falling back to the computer's Khmer font when offline.

## USD / KHR dual currency (cash in dollars and riel)

- **Stores → Riel cash**: turn it on and set the **exchange rate** (riel per $1, e.g. 4100). Prices, reports and
  card / KHQR payments stay in dollars; riel is for cash. Riel is always rounded to **100 riel** (no coins).
- The POS cart and the customer display show the total in riel too (rounded **up**, so the customer never pays less).
- **Pay**: *Cash $* and *Cash ៛* are separate methods with their own note buttons (៛1,000 … ៛100,000), and can be
  mixed (e.g. $2 + ៛7,600). The riel paid is saved with the rate used; the server checks its dollar value
  (offline tills may use a rate up to 5% old).
- **Change**: *$ + ៛* (whole dollars in USD, the rest in riel, the usual way), *All ៛* or *All $*. The choice is
  remembered on the till. Receipts show the riel paid, the change in both currencies and the rate.
- **Shifts** have two drawers: dollars and riel. Opening, expected and counted riel (riel received − riel change),
  with the difference when the shift is closed.

The shared rounding rules are in `pos-backend src/sales/cash.ts` (used by both the API and the POS).

## Cashier controls (discount limit, manager PIN, refunds, voids, audit log)

- **Discount limit per store** (Stores → Cashier controls, default 10%): a cashier's manual discounts (line and whole
  sale together, as % of the sale after promotions) above the limit need a **manager PIN** when paying. Promotions,
  coupons and points do not count. Managers have no limit. Over-limit discounts cannot be given offline.
- **Manager PIN**: each manager sets their own 4–8 digit PIN with the key button in the top bar (needs their password;
  easy PINs like 1111 or 1234 and PINs another manager already uses are refused). On the cashier's screen the manager
  types it on a keypad. The approval is for that action only (that discount %, that sale), works once, for 5 minutes.
  Five wrong PINs lock that cashier's requests for 15 minutes. A manager of another store cannot approve.
- **Refunds**: cashiers can now refund from Sales with a manager PIN (or without one if the store turns
  *Cashier refunds need a manager PIN* off).
- **Void**: cancels a whole sale from today that has not been refunded and was paid one way. Stock, points, coupon and
  wallet are put back, the money goes back the way it was paid, and the sale shows as *Voided*. Cashiers need a PIN
  (store setting). Older or part-refunded sales use Refund.
- **Audit log** (Administration → Audit log, managers): manual discounts (and who approved them), PIN approvals and
  wrong PINs, refunds and voids with reasons, price changes, stock adjustments, points and wallet adjustments, wallet
  blocks, user and store changes, logins and failed logins. Quick filters for discounts, refunds, voids, wrong PINs
  and failed logins; click a row for the details. Entries are never edited.

Demo PINs: manager.pp **2580**, manager.sr **1397**, admin **9024**.

## Reports section filter

The Reports page has a **section** drop-down next to the other filters, so a long page can be read one part at a
time. The four total cards (net sales, transactions, gross profit, refunds) stay on top for every choice.

- **All sections**: every section, as before.
- **Sales**: net sales by day / week / month / store, busy hours, order type, payment methods, profit.
- **Products**: sales by category, sizes and drink options, sizes per drink, top products, slow movers.
- **Delivery partners**: orders, partner owes, commission and net due (or "no partner orders" for the period).
- **Staff & control**: discounts, refunds, voids and wrong PINs; cashiers.
- **Stock & kitchen**: ingredients used, bakery production and waste, stock value now.
- **Marketing**: wallet cards, coupons, gift vouchers, promotions, loyalty.

The choice is kept in the address (`/reports?tab=staff`), so a link or a reload opens the same section.

## API log (Administration → API log, super admins only)
Every BROWN call with its request body and answer, to debug the integration:
- **IN**: BROWN's server calling the POS with its API key (checkout, orders, order status, member QR).
- **OUT**: the POS calling BROWN's API (menu sync, store sync), including calls BROWN never answered ("No answer").
- Filters: direction, success / errors, path, order number, dates. Click a row to see the request and answer as JSON, with Copy buttons.
- BROWN's sign-in fields (dev_kid, username, user_access_token, data_enc, data_encryption), API keys, PINs and passwords are stored as `***`; card numbers keep their last 4 digits.
- Kept 30 days. Page address: `/integration-log`.
