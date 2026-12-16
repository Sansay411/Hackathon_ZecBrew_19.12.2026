# ZecBrew — a coffee-shop till in Telegram that takes shielded ZEC

> Zcash Build Weekend (Kazakhstan, 19–20 Dec 2026) · Track **I. Payments, Finance & Commerce**
> Русская версия описания: [README.ru.md](README.ru.md)

## 1. Team

| Name | Role | Contact |
|---|---|---|
| Sansay Ko <!-- TODO: проверьте имя --> | Everything: backend, Telegram bot, Mini App, Zcash integration | Telegram: @TODO · GitHub: [@Sansay411](https://github.com/Sansay411) |

<!-- TODO: если есть тиммейты, добавьте строки. Максимум 4 человека. -->

## 2. Description

Small coffee shops in Kazakhstan already run their day in Telegram, but taking crypto means a separate terminal,
a merchant dashboard, staff training, and, on transparent chains, publishing the shop's whole revenue and every
customer's payment history.

**ZecBrew** turns a Telegram bot into a till:

1. The **barista** taps drinks in a Telegram Mini App (or right in the bot chat) and presses "Issue bill".
2. The bot shows a **ZIP-321 QR code**. The customer scans it in Zashi / Zingo / any Zcash wallet; amount and memo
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

### What existed before the event and what was built during it

Built **before** Build Weekend (15–18 Dec 2026). Baseline commit `f3d191e` (16 Dec):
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

Built **during** Build Weekend (19–20 Dec): see commits after the baseline commit.
<!-- TODO: перед сабмитом перечислите здесь, что сделано за выходные (тема Wallet/Kaspi, экран клиента, чаевые, testnet-прогон…). -->

Reused third-party code: only the npm dependencies in `package.json` (express, grammy, qrcode, three.js; all MIT) and the
external `zcash-devtool` binary (MIT/Apache-2.0), which is called as a separate process, not vendored.

### Use of AI

<!-- TODO: проверьте и поправьте под то, как было на самом деле. -->
AI assistants (Claude, Codex) were used: Codex generated the logo images (`prompts.json` in the design folder) and the
3D icons in `web/assets/3d`, the festive 3D props and mascot in `web/assets/fx` (prompts in `web/assets/fx/manifest.json`),
and an AI coding assistant wrote a large share of the code and documentation from the author's specs. The author
designed the product, the role/key model and the payment flow, reviewed and tested all code, and can explain
any part of it.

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

Network: **testnet (TAZ)** is the default and the one used in the demo. Mainnet works by switching
`ZCASH_NETWORK=main` and the lightwalletd host, but the code has not been security-reviewed.

## 4. Installation

Requirements: **Node.js ≥ 22.13** (uses built-in `node:sqlite`; Node 24 is fine). Windows, macOS or Linux.

```bash
git clone <this repo>
cd zecbrew            # the folder with package.json
npm install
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

Open http://localhost:3000 (the UI is in Russian). A role switcher at the top lets you act as Barista / Owner / Accountant / Guest.
Payments are simulated with the "🧪 Демо" buttons, but go through **the same pipeline** as real ones
(mempool → confirmations → paid; also underpay / overpay / no-memo variants).
The rate is live; offline, set `ZEC_RATE=150000` in `env.demo`.

Guest screen: press **🖥 Экран гостя** in the till header (or Owner → Settings → "Экран гостя и самозаказ").
Open it on a second monitor or tablet: every bill the barista issues appears there with the QR.
The same settings section has the table QR for **self-order from the phone**.

### B. Real testnet payments

```bash
cp env.example .env
# fill in: ZCASH_NETWORK=test, ZCASH_ADDRESS=utest1…, ZCASH_UFVK=uviewtest1…,
#          PAYMENT_PROVIDER=devtool, DEVTOOL_BIN=<path to zcash-devtool>, LIGHTWALLETD=testnet.zec.rocks:443
npm run wallet:init -- --birthday <block height shortly before the first payment>
npm run zcash:check        # checks lightwalletd, the view-only wallet and shows received notes
npm start
```

Create a bill at http://localhost:3000, scan the QR with a testnet wallet and pay. After 1 confirmation
(~75 s + sync interval) the order turns "Paid", and `npm run zcash:check -- --tx <txid>` shows the transaction.

### C. Telegram

1. Create a bot in @BotFather, get the token.
2. Expose port 3000 over HTTPS: `cloudflared tunnel --url http://localhost:3000` (or ngrok).
3. In `.env`: `BOT_TOKEN`, `PUBLIC_URL=<tunnel URL>`, `OWNER_TG_IDS=<your Telegram id>`, **`DEV_AUTH=0`**.
   (The server refuses to start with `DEV_AUTH=1` together with a bot token or a public URL.)
4. `npm start`. The bot gets a "Касса" menu button (Mini App) and `/new`, `/orders`, `/report`, `/screen`, `/staff`, `/key`.

## 6. Testing

```bash
npm test                 # 30 unit/integration tests, offline (+1 live test, skipped by default)
LIVE=1 npm test          # + live connection to testnet lightwalletd (testnet.zec.rocks)
```

On Windows PowerShell: `$env:LIVE=1; npm test`.

Covered: ZIP-321 URI and memo encoding, memo decoding, payment→order matching, Telegram `initData` HMAC
validation, mempool → confirmation → paid, underpayment and remainder QR, overpayment, payment without memo,
unmatched payments, late payments, rate median / outlier rejection / staleness, lightwalletd protobuf parsing,
HTTP role checks (barista cannot read the UFVK, revenue or past shifts), unsafe `DEV_AUTH` refusal.

Manual check in demo mode (`npm run demo`):
1. Barista (Бариста): add 2 × Капучино + Круассан → "Выставить счёт" → QR with amount in ZEC and the order code.
2. Simulate a full payment → "confirming" → "✅ Заказ оплачен".
3. Try "🧪 Демо: недоплата": the order stays open and the QR switches to the remaining amount.
4. Accountant (Бухгалтер): "Выручка" shows the order, CSV export works; "Ключ" shows the UFVK.
5. Barista: the "Ключ" and "Выручка" tabs are not available.

## 7. Limitations

- **Testnet only in the demo**; no security audit — do not use with significant mainnet funds.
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
