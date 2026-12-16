# ZecBrew — a coffee-shop till in Telegram that takes shielded ZEC

> Zcash Build Weekend (Kazakhstan, 19–20 Dec 2026) · Track **I. Payments, Finance & Commerce**
> Русская версия описания: [README.ru.md](README.ru.md)

## Choose a mode

| Entry point | Purpose | What actually happens |
|---|---|---|
| Local demo: `npm run demo` | Till, guest screen, self-order, staff roles and reports | Local SQLite + simulated payments. No TAZ or ZEC is sent. |
| Telegram Serverless: `npm run tg:build` | Personal Mini App preview | Isolated practice orders, not a shared merchant account. No wallet, chain sync, cashier permissions or staff data. |
| Node.js service: `npm start` | Shared till, optional Telegram bot and a separate testnet integration | Requires explicit configuration and persistent storage. The `mock` provider never talks to a blockchain. |

Start with **[the demo](#5-running)**. Do not scan a demo invoice to pay or put a seed phrase or spending key on the server.

## 1. Team

| Name | Role | Contact |
|---|---|---|
| Sansay Ko <!-- TODO: проверьте имя --> | Everything: backend, Telegram bot, Mini App, Zcash integration | Telegram: @TODO · GitHub: [@Sansay411](https://github.com/Sansay411) |

<!-- TODO: если есть тиммейты, добавьте строки. Максимум 4 человека. -->

## 2. Description

Small coffee shops in Kazakhstan already run their day in Telegram, but taking crypto means a separate terminal,
a merchant dashboard, staff training, and, on transparent chains, publishing the shop's whole revenue and every
customer's payment history.

**ZecBrew** turns a Telegram bot into a till. This describes the full Node.js service, not the Serverless preview:

1. The **barista** taps drinks in a Telegram Mini App (or right in the bot chat) and presses "Issue bill".
2. The bot shows a **ZIP-321 QR code**. With a configured chain provider, the customer scans it in a compatible wallet; amount and memo
   with the order code are filled in automatically.
3. The server watches the shop's address **with a viewing key only** and flips the order to
   "✅ Paid" after the configured number of confirmations. The barista gets a haptic + the bot message updates.
4. The **accountant** sees revenue in ₸ and ZEC, top items, a CSV export and the shop's **UFVK**: they can audit every
   incoming payment, but cannot spend a single zatoshi.
5. The **owner** manages the menu and team. The spending key never leaves the owner's own wallet.

Roles are enforced server-side:

| | Barista | Accountant | Owner |
|---|---|---|---|
| Create bill, show QR | ✅ | — | ✅ |
| Orders | current shift only | all | all |
| Revenue, CSV | — | ✅ | ✅ |
| Viewing key (UFVK) | — | read | read & set |
| Menu, team | — | — | ✅ |

### Pre-event development history

Built **before** Build Weekend. Baseline commit `f3d191e` (16 Dec):
the order/role/report core, ZIP-321 QR, payment watcher with `mock` / `devtool` / `rpc` providers,
a dependency-free lightwalletd gRPC client, live ZEC rate (median of 3 sources), Telegram bot and Mini App, tests.

Also built **before** the event, in the commits right after the baseline (16 Dec):
- premium dark UI for the till (graphite, Zcash gold, violet glass), tablet layout with a sticky cart, coin-rain and
  "glass vault" animation on payment;
- 12 3D icons for the menu and UI (`web/assets/3d`, generated with Codex);
- the **guest screen** (`/customer`): a second display at the till that shows the bill and QR, plus a procedural
  three.js scene (glass cup with drink layers, golden stirrer, steam, ZEC coins falling into the cup);
- **self-order from the guest's phone** (`/customer?mode=order`): pick a drink in the 3D "cutout", tips 0–15 %,
  pay with ZEC, watch the drink being prepared; secret per-cafe link with rotation, rate limit, HMAC key per order;
- `/screen` bot command (table QR), tips and order source in the database, tests for the public API;
- live three.js models instead of flat icons (`web/3d`: drinks, pastries, ZEC coin, glass gift with coin physics on
  payment), one shared WebGL canvas for all 3D slots on a page;
- "Winter" redesign of all three surfaces (`web/theme.css`, `web/winter.js`): blue stage with bokeh and snow, pearl
  cards, white pills, large amounts, and festive 3D props and a zebra mascot rendered with Codex (`web/assets/fx`).

Other **pre-event** work includes revised till and guest views, new branding, updated WebGL models, a separate
Telegram Serverless demo and regression tests for permissions and payment states. This section is a development
record, not a declaration that any work was completed during the event.

Third-party dependencies are listed in `package.json` and locked in `package-lock.json`. The full service can call the
external `zcash-devtool` binary (MIT/Apache-2.0) as a separate process; it is not vendored.

### Use of AI

<!-- TODO: проверьте и поправьте под то, как было на самом деле. -->
AI assistants (Claude, Codex) were used: Codex generated the logo images (`prompts.json` in the design folder) and the
3D icons in `web/assets/3d`, the festive 3D props and mascot in `web/assets/fx` (prompts in `web/assets/fx/manifest.json`),
and an AI coding assistant wrote a large share of the code and documentation from the author's specs. AI assistance also covered the redesign, Serverless preview and testing. Confirm team credits and any review claims with the contributors.

## 3. Zcash Integration

| What | Where | Zcash feature |
|---|---|---|
| Payment request QR: `zcash:<addr>?amount=…&memo=<base64url>&label=…` | `src/zcash/zip321.js` | **ZIP-321** payment URIs |
| Order code `ZB-XXXXXX` in the memo, used to match payment → order | `src/zcash/watcher.js` (`decodeMemo`, `attributeNote`) | **Encrypted memos (ZIP-302)** |
| Server only holds the **UFVK**; a view-only wallet decrypts incoming notes | `src/zcash/devtool.js`, `scripts/wallet-init.mjs` | **Unified Full Viewing Keys** |
| Compact-block sync via public lightwalletd (`testnet.zec.rocks:443`), no full node required | `zcash-devtool wallet sync` + `src/zcash/lightwalletd.js` | **lightwalletd / CompactTxStreamer** |
| Own gRPC client: `GetLightdInfo`, `GetLatestBlock`, `GetTransaction` for chain tip and confirmations | `src/zcash/lightwalletd.js` | lightwalletd gRPC |
| Alternative provider: `z_listreceivedbyaddress` on zcashd / zallet with an imported viewing key | `RpcProvider` in `src/zcash/watcher.js` | full-node JSON-RPC |
| Accountant gets the UFVK as QR / text (`/key` in the bot is sent with `protect_content`) | `src/api.js`, `src/bot.js` | **selective disclosure** |

Payment logic (`src/services/orders.js`):
- amounts are converted from ₸ to zatoshi and rounded **up** to 0.00001 ZEC;
- `ZCASH_MINCONF` confirmations (default 1, ~75 s) before "paid"; mempool payments are shown as "confirming";
- **underpayment** → order stays open and the QR is regenerated for the remainder;
- **overpayment** → order is paid and flagged for a refund;
- **late payment** (after expiry) is still accepted and flagged;
- payment **without memo** → matched by exact amount only if exactly one open order has that amount;
- each note (`txid:pool:index`) is counted once; unknown payments land in "Unmatched" for the accountant.

Trust model (what the operator/app enforces, not the chain):
- the server can see all incoming payments to the shop (it has the UFVK), but **cannot spend**;
- matching by memo trusts that the payer did not edit the memo; amount-only matching can be ambiguous and is
  then left to a human;
- fiat prices depend on the rate the server fetched (CoinGecko / Binance / Kraken median, with a spread guard).

Network: `ZCASH_NETWORK=test` selects the test network for chain providers. It does **not** turn a mock
payment into a testnet transaction. No mainnet readiness or security audit is claimed.

## 4. Installation

Requirements: **Node.js ≥ 22.13** (uses built-in `node:sqlite`; Node 24 is fine). Windows, macOS or Linux.

```bash
# In the existing zecbrew folder containing package.json:
npm ci
```

For real testnet payments (optional, not needed for the demo mode):
1. Build `zcash-devtool`: `git clone https://github.com/zcash/zcash-devtool && cd zcash-devtool && cargo build --release`.
2. A testnet wallet with TAZ (Zashi/Zingo on testnet, faucet: https://fauzec.com) — this is the "customer".
3. The shop's Unified Address (`utest1…`) and its **UFVK** (`uviewtest1…`), exported from the shop's own wallet.

## 5. Running

### A. Demo mode — no Telegram, no Zcash node, ~1 minute

```bash
npm run demo
```

Open http://localhost:3000 and choose a role in the demo bar. Keep this local: demo users can switch roles.
Choose a drink and create a bill. A mock "payment" moves from pending to confirming to paid; a partial payment
regenerates the request for the remainder. No funds move. For a fixed rate offline, set `ZEC_RATE=150000`
in the local demo environment. Set `DB_PATH=:memory:` to use a disposable database. Start a fresh shell
before running any other mode so these overrides are not inherited.

To pair a second device or browser view, use the guest display control in the till or the owner's settings.
The table QR in settings opens **self-order**, not the shared till display. These are access links: don't paste
them into public issues or logs. Rotating links invalidates earlier URLs. A localhost link is only accessible
on the same machine; use a separate browser window when testing locally.

### B. Testnet integration (separate from demo)


```bash
# For a fresh setup only, copy env.example to .env without overwriting existing settings.
# fill in: ZCASH_NETWORK=test, ZCASH_ADDRESS=utest1…, ZCASH_UFVK=uviewtest1…,
#          PAYMENT_PROVIDER=devtool, DEVTOOL_BIN=<path to zcash-devtool>, LIGHTWALLETD=testnet.zec.rocks:443
npm run wallet:init -- --birthday <block height shortly before the first payment>
npm run zcash:check        # checks lightwalletd, the view-only wallet and shows received notes
npm start
```

Use a separate database and a testnet-only wallet. With Telegram enabled, open the till from the authenticated bot.
A real testnet check requires an independent testnet observation; a successful mock checkout or network ping is not evidence of a payment.

### C. Telegram on the Node.js service

1. Stop any local demo before opening a tunnel. Create a separate bot in @BotFather and get the token.
2. Expose port 3000 over HTTPS: `cloudflared tunnel --url http://localhost:3000` (or ngrok).
3. In `.env`: `BOT_TOKEN`, `PUBLIC_URL=<tunnel URL>`, `OWNER_TG_IDS=<your Telegram id>`, **`DEV_AUTH=0`**.
   (The server refuses to start with `DEV_AUTH=1` together with a bot token or a public URL.)
4. `npm start`. The bot gets a "Касса" menu button (Mini App) and `/new`, `/orders`, `/report`, `/screen`, `/staff`, `/key`.

### D. Telegram Serverless preview

This is an alternative to C, not a second handler for the same live bot. Use a separate, empty test bot.
The preview supports private-chat `/start` and `/help`, with a per-user demo cart/order flow. The /start reply includes an animated welcome and a button to the coffee storefront; /help is text-only. Supported Telegram clients open the app fullscreen. A cart draft can be recovered for six hours on this device; prices are always taken from the current menu. The public web storefront is a read-only menu with a link to Telegram; it does not collect orders or payments. The preview uses a coin instead of a QR code and
cannot request a wallet transfer. It has no shared SQLite database, guest display, merchant roles, UFVK or live
funds. Each user's history holds up to 24 practice orders. Orders older than 24 hours are hidden; storage expires 24 hours after the last write.

1. Run `npm run tg:build` to prepare the allowlisted Mini App files locally; this does not publish anything.
2. For deployment only, use `npx tgcloud login` with the bot's **Serverless CLI access** credential, not its
   Bot API token. Keep credentials out of source files and shell history.
3. Run `npx tgcloud status` and verify the destination. **`npm run tg:deploy` replaces remote modules**; do not
   use it on a running bot without reviewing the target and preserving the current deployment.
4. In BotFather, use the URL returned by the push for both the Mini App and menu button. Verify from the
   private chat in Telegram, not by opening an anonymous browser tab.

## 6. Testing

```bash
npm test                 # offline suite; live network check skipped by default
LIVE=1 npm test          # + live connection to testnet lightwalletd (testnet.zec.rocks)
```

On Windows PowerShell: `npm.cmd test`. The optional live check contacts a testnet node, not a wallet.

Covered: ZIP-321 URI and memo encoding, memo decoding, payment→order matching, Telegram `initData` HMAC
validation, mempool → confirmation → paid, underpayment and remainder QR, overpayment, payment without memo,
unmatched payments, late payments, rate median / outlier rejection / staleness, lightwalletd protobuf parsing,
HTTP role checks, Telegram identity validation, guest order isolation, repeat simulation guards, mock-to-report
consistency and unsafe `DEV_AUTH` refusal.

Manual check in demo mode (`npm run demo`):
1. Barista (Бариста): add 2 × Капучино + Круассан → "Выставить счёт" → QR with amount in ZEC and the order code.
2. Simulate a full payment: "Оплатить полностью" → confirming → paid.
3. Create another bill and try the partial payment option: the order stays open and the QR switches to the remaining amount.
4. Accountant (Бухгалтер): "Выручка" shows the order, CSV export works; "Ключ" shows the configured viewing key or a not-configured message.
5. Barista: the "Ключ" and "Выручка" tabs are not available.

## 7. Limitations

- **Demo payments are simulated**, not on testnet or mainnet. Do not use this prototype for real funds.
- The `devtool` provider needs a locally built `zcash-devtool` (Rust). There is no in-process light client yet.
- Detection latency = block time (~75 s) × `ZCASH_MINCONF` + `SYNC_MS`. `ZCASH_MINCONF=0` (instant, mempool) is
  supported only with the `rpc` provider and is risky.
- One shared shop address; payments are matched by memo. A wallet that drops or edits the memo falls back to
  amount matching, which can be ambiguous. Per-order diversified addresses are on the roadmap.
- Refunds are manual: the sender of a shielded payment is not visible, the barista must ask the customer for an address.
- The ZEC/₸ rate comes from public APIs (CoinGecko, Binance, Kraken + open.er-api.com for USD→KZT). If all are
  down for longer than `RATE_MAX_AGE_MS`, bills are not issued.
- One shop per server; staff roles live in a local SQLite file.
- `DEV_AUTH=1` is for local development only.

## 8. Demo

- Video (≤ 3 min): <!-- TODO: ссылка на пост в t.me/zcashkz/595/… -->
- Screenshots: <!-- TODO: касса, QR, «оплачено», выручка -->

License: MIT (see [LICENSE](LICENSE)).
