# ZecBrew

**A café till for Kazakhstan on Zcash testnet** · Payments, Finance & Commerce · [По-русски](README.ru.md)

## Team

**Артём (Sansay)** defined the café workflow, product requirements and visual direction, and reviewed the interface through successive iterations.

**AI disclosure.** Claude, OpenAI coding assistants (including Codex), and Google Gemini / Antigravity generated substantial parts of the server, Mini App, Zcash adapters, tests, visual assets and documentation. They also helped debug and revise the implementation. The 3D product renders in `web/assets/3d` started from the Blender studio pipeline (`scripts/render-zecbrew-studio.py`, models in `web/3d/models`); on 19 Dec the café renders in `web/assets/3d` were regenerated with Gemini / Antigravity (`image-generator`) and cut out with `rembg` (`u2net`) (`cocoa.webp` was color-harmonized with Pillow). The logo prompts are in `web/assets/icon-prompts.json`. During the event (19 Dec) the menu photos, site hero, ZEC coin and animations in `web/assets/gen` were generated with OpenAI Codex CLI 0.171.0 (`image_gen`, image model `gpt-image-2`); every prompt is listed in `web/assets/gen/MANIFEST.md`. After the owner's review the UI went back to the light theme with the studio photos/renders, so this dark photo set is kept in the repo but not wired in. The GIFs were assembled with Pillow (`web/assets/gen/make_gifs.py`). On 20 Dec the product photos in `web/assets/studio` were generated with OpenAI Codex CLI image generation, and Claude rebuilt the look of the till and guest screens around them (`web/ui/`, `web/customer-studio.css`). During the event, Claude (Anthropic) wrote the new till/Mini App (`web/app.html`, `web/ui/`), the public site (`web/index.html`), team/guest controls, and the removal of payment simulation; Gemini / Antigravity added the Ironwood/Orchard pool labels, sanitized JSON proof export (`/api/report/proof.json`), the `RU / KZ / EN` storefront switcher and the reusable-core / accounting-limits sections. On 20 Dec, OpenAI coding assistants also reviewed and hardened the local checkout, settlement handling, Telegram launcher and receipt privacy. Automated fixture tests are not a real on-chain payment or an external security audit.

**Fonts and third-party assets.** Onest, Unbounded, JetBrains Mono and Golos Text are bundled locally under the SIL Open Font License 1.1 (see [web/assets/FONTS.md](web/assets/FONTS.md)). npm dependencies are listed in [package.json](package.json): express, grammy, qrcode, three (all MIT). `zcash-devtool` (MIT/Apache-2.0) is an external binary, not vendored; the repository holds only our patch to it.

**Development history.** The project was started before the 19–20 December 2026 Build Weekend. Everything up to commit `83ed1aa` (17 Dec) is pre-event: the till, QR and watcher (`f3d191e`), guest and Telegram flows (`5610404`), testnet integration, reconciliation, hardening, tests and documentation.

Made during the event (19 Dec, from 11:00 Astana):
- `2f870ec`: snapshot of local work done on the morning of 19 Dec (files modified 10:30–12:43 Astana): readiness gate that hides the QR until the view-only wallet has scanned to the tip, light guest-screen redesign, new fonts and re-rendered 3D assets, docs. `72ce6b6` only normalizes line endings.
- Removal of every payment simulation: no `/simulate` routes, no mock provider in the running server, no Telegram Serverless demo.
- Light minimal till / Mini App with tabs Меню, Счёт, Заказы, Zcash, Выручка, Управление and a public site.
- 20 Dec: studio layout for the till and guest screens (product photos, order and invoice as a receipt that prints out of a slot, a new payment confirmation), the invoice QR drawn in the café's own style from the same ZIP-321 URI (`src/qr-art.js`), a Telegram launcher (`npm run telegram`), the `/start` greeting with its animation, a stable Mini App address on Telegram Serverless that hosts the screens and calls the till, counting payments that settle in the Ironwood pool, Telegram header and bottom-bar colors that follow the screen, team profiles with one-time 48h invite links, guest access modes, one-tap phone payment copy buttons (`Адрес / Сумма / Memo` + collapsible QR + «Мои заказы»), `Ironwood · NU6.3` / `Orchard` pool labels, sanitized `/api/report/proof.json` export, `RU / KZ / EN` public site switcher, merchant/accounting-boundary sections and documentation updates.

## Description

A barista rings up two espressos in tenge. Two customers can owe the same amount, so the till needs to identify **which bill** was paid, not just how much arrived. The testnet checkout assigns a receiving address to each bill. The buyer signs in their wallet; the café checks incoming payments without handling spending keys.

There is **no demo or simulated payment mode**. An order becomes «Оплачено» only after the café's view-only wallet decrypts a matching shielded note (Orchard or Ironwood) on Zcash testnet and it reaches the configured confirmations. The server refuses to start with `PAYMENT_PROVIDER=mock` (that class exists only as a unit-test double).

| Entry point | What it is |
|---|---|
| `http://localhost:3001/` | Public site: menu, how payment works, privacy model, live testnet height |
| `http://localhost:3001/app` | Till and Telegram Mini App: Меню → Счёт (QR, address, memo, confirmations, txid) → Заказы, Zcash, Выручка, Управление |
| `http://localhost:3001/customer?...` | Guest display at the counter and self-order from a table QR |

The Express service keeps a shared SQLite ledger. A **barista** issues bills and follows current orders. An **accountant** reviews receipts, reconciliation and exports reports. The **owner** can also manage prices, stop-list, staff and guest screens.

## Zcash Integration

```mermaid
flowchart LR
  Buyer["Buyer wallet (TAZ, Orchard / Ironwood)"]
  TG["Telegram Mini App / Browser"]
  API["Express + SQLite till"]
  DT["zcash-devtool (UFVK view-only + watch-mempool)"]
  LWD["lightwalletd (testnet.zec.rocks:443)"]
  Book["Accountant: CSV / sanitized JSON proof"]

  TG -->|"Create bill / read status"| API
  API -->|"Diversified UA + ZIP-321 QR"| TG
  TG -.->|"Scan / copy URI, address, amount, memo"| Buyer
  Buyer -->|"Shielded TX (signed on buyer device)"| LWD
  DT -->|"Compact blocks, mempool & enhance"| LWD
  DT -->|"Decrypted notes (no spend key)"| API
  API -->|"Reconciliation report"| Book
```

1. **Request.** The till locks in the bill's conversion rate. [The encoder](src/zcash/zip321.js) rounds the requested amount up to the nearest 1,000 zatoshis and builds a [ZIP-321](https://zips.z.cash/zip-0321) URI. The QR contains a recipient, amount and a base64url-encoded memo with the order code. Base64url is not encryption: anyone who scans the QR can read it.
2. **Receive.** In `devtool` mode a dedicated [zcash-devtool](https://github.com/zcash/zcash-devtool) wallet, initialized from the café's Unified Full Viewing Key (UFVK), generates a diversified Orchard receiving address per bill. Since NU6.3 a payment to that receiver settles in the Ironwood pool; the till matches both. The buyer uses the **current invoice QR**, not the wallet's default address. No seed or spending key belongs on the server.
3. **Settle.** The [wallet adapter](src/zcash/devtool.js) synchronizes with lightwalletd at `testnet.zec.rocks:443`. The wallet decrypts incoming notes locally. The [watcher](src/zcash/watcher.js) and [order service](src/services/orders.js) match the recipient and count confirmed funds. With zero tolerance, a partial payment leaves the balance due; the full confirmed amount closes the bill. A matching amount alone cannot identify a devtool bill. A conflicting order code in the memo leaves the payment unmatched. If a later wallet snapshot loses a credited output, the [reconciliation logic](src/zcash/reconciliation.js) rechecks whether the bill is still covered.
4. **Show it at once.** A block takes over a minute, so the till also watches the lightwalletd mempool. `zcash-devtool wallet watch-mempool` (our read-only addition, [tools/zcash-devtool-watch-mempool.patch](tools/zcash-devtool-watch-mempool.patch)) decrypts mempool transactions locally with the viewing key, and both screens show "Payment received" within seconds. These notes have zero confirmations: the order is marked paid and counted as revenue only after a block. A transaction that is never mined disappears from the order. Without the patched binary the till works as before and reacts after the block.
5. **Reconcile.** In **Выручка → Сверка с Zcash**, the accountant or owner can compare the payment's TXID, pool (`Ironwood · NU6.3` / `Orchard`), amount and memo with the latest wallet snapshot. The report is also available through authenticated `GET /api/report` (`reconciliation.rows`), `GET /api/report/reconciliation.csv`, and a proof export for a selected bill: `GET /api/report/proof.json?order_id=<id>` (no rows without a selected ID). Share only the intended receipt with consent: even without the memo, order code or address, its exact amount is linked to its TXID. A stale snapshot cannot mark a payment as verified. An explorer can show transaction inclusion, **not** the shielded recipient, value or memo. Opening an explorer link discloses the TXID to that site.

**Privacy boundary.** Shielding protects transaction details on chain, not the café's database, the QR, the payer's screen or messages sent through Telegram. The operator controls the server and can read wallet history via the UFVK. Authorized staff can see order data; accounting reports contain sensitive payment details. Protect database files, backups, logs, exported CSVs, guest links and the viewing key. The server relies on its wallet sync and lightwalletd, which can observe transaction lookups. The till does not run an independent full node.

## Installation

Use **Node.js 22.13 or newer** with npm and built-in `node:sqlite`. From the directory containing [package.json](package.json):

```sh
npm ci
```

This installs Express, grammY, QRCode and three.js from [the lockfile](package-lock.json). The external wallet CLI is not bundled. ZecBrew is [MIT-licensed](LICENSE). On Windows PowerShell use `npm.cmd` in place of `npm`. Running the till needs a testnet view-only wallet (below); there is no wallet-free mode.

For testnet only, follow [the testnet setup](docs/TESTNET.md) for the external CLI, an isolated view-only wallet, network access and a **separate** testnet payer with TAZ. Check that the payer's build explicitly supports **testnet, Orchard and ZIP-321**. Do not assume a regular Zashi/Zodl installation supports TAZ.

## Running

**Local testnet.** Start in a clean shell and follow the [step-by-step guide](docs/TESTNET.md).

1. Run `npm run testnet:network` for a network-only check. Copy [env.testnet.example](env.testnet.example) to `env.testnet` only if absent.
2. Set `DEVTOOL_BIN` and the dedicated testnet `ZCASH_UFVK` privately. The launcher reads the starting address from the wallet if `ZCASH_ADDRESS` is empty. This is not the invoice address.
3. Keep `PAYMENT_PROVIDER=devtool`, `ZCASH_NETWORK=test`, at least one confirmation, zero tolerance and isolated storage for each café viewing key. The template uses `PORT=3001`, `DB_PATH=./data/testnet.db` and `DEVTOOL_WALLET_DIR=./data/viewonly-wallet` (all inside the git-ignored `data/`). Leave `BOT_TOKEN` empty for local sign-in (`DEV_AUTH=1`, loopback only) and pick a role with `/app?as=barista`, `?as=owner` or `?as=accountant`. Run these commands in order, stopping on any failure:

```sh
npm run testnet:init
npm run testnet:check
npm run testnet
```

Open [localhost:3001/app](http://localhost:3001/app). While the wallet is behind the chain tip the header shows a notice and the till refuses new bills («Касса сверяется с сетью»); the block height is on the **Zcash** tab (owner). Then create a fresh bill. At the example rate of 100,000 ₸ per TAZ, one 900 ₸ espresso requests **0.009 TAZ**. On the buyer's device, check the test network, recipient, amount and memo before personally approving a TAZ transfer. Wait for sync and the configured confirmations. If a transaction was sent but the till has not updated, **do not pay twice**; check the wallet and synchronization first.

After settlement, open a second clean terminal in the project directory and run `npm run testnet:check -- --tx <TXID>` with the payer's full 64-hex transaction ID (replace the brackets too).

**Optional Telegram integration.** This is a persistent Node service; use a bot token that belongs only to this service.

To try it from your own computer: put `BOT_TOKEN` and `OWNER_TG_IDS` in a git-ignored `env.telegram` file next to `env.testnet` (so the local till keeps working without them), stop the local till and run `npm run telegram`. It opens a temporary `cloudflared` tunnel, sets `DEV_AUTH=0` and a separate database, and starts the till with the bot. The Node port remains on `127.0.0.1`; if the tunnel dies the launcher shuts down the bot and till rather than leaving a dead link in use. Restart the launcher to get a new tunnel. Verify a receipt from this session with **`npm run telegram:check -- --tx <TXID>`**; `testnet:check` instead looks in the local till ledger. `TELEGRAM_DB_PATH` overrides the Telegram default `./data/telegram.db` for both launcher and check.

If `env.telegram` also has `ZECBREW_TGCLOUD_TOKEN` (the bot's Telegram Serverless token), the launcher builds a fresh temporary bundle from `web/` (`scripts/tg-build.mjs`) and deploys it to the bot's stable `https://app<bot id>.tgcloud.ai/` address. That copy holds only the screens: the till, its database and payment checks stay on your computer, and the screens call its API through the tunnel (the till allows that one origin). The screens have to be served from the address the bot opens, because Telegram ignores Mini App methods such as header colors and the Back button from any other origin. All till and guest buttons use that address, so they keep working after a restart (the counter-display button opens the tunnel address directly, to keep its secret off the hosted copy).

For an **offline build only**, run `npm run telegram:build -- --api-url https://till.example --out <new-empty-folder>`; replace the placeholders. This neither connects to the origin nor starts/deploys anything. Without `--out` the build prints a fresh temporary output directory.

For a lasting deployment:

1. On a persistent Node host, serve the Mini App and its API at the same public HTTPS origin (set `PUBLIC_URL` to the origin, with no path). Terminate TLS at the host or reverse proxy, and keep the raw Node port private. Binding defaults to loopback; only set `LISTEN_HOST=0.0.0.0` behind an explicitly secured container/proxy. `SHOP_TIME_ZONE` controls the shop's business dates (default `Asia/Almaty`). A database from another access mode, network or provider is rejected before migration; for an old unscoped or unknown database, keep a backup and use a separate fresh ledger rather than reusing it automatically. Configure a separate bot's `BOT_TOKEN`, `OWNER_TG_IDS` and `DEV_AUTH=0` privately. Do not expose local role switching. Use a distinct `DB_PATH` for each authentication mode, provider and network.
2. For TAZ, configure a view-only wallet and run the testnet preflight and launcher above on that host (`PAYMENT_PROVIDER=devtool`, `ZCASH_NETWORK=test`). Only the buyer's separate wallet signs and sends. The bot's menu button opens `PUBLIC_URL/app` for staff.
3. In a private chat with the Node bot, `/start` sends the café greeting with an «Открыть кофейню» button for the guest or staff flow; `/help` lists the commands. `/order` gets the current self-order link and includes a browser fallback. Staff `/screen` provides the table QR and a separate private counter display. Share only the table QR with customers. A wallet link may need to be copied out of Telegram or scanned from a second screen. Use the current QR in the Mini App; an older chat photo can keep showing an outdated invoice.
4. Upgrading from an older shared-token build? The owner should select **Сменить ссылки** once and reprint the table QR.

### Team and guest access

**Team** (owner, **Админ → Команда**). Add a person with a role, position, phone and note. With a Telegram ID only that account gets access. Without one, the till issues an invitation link `t.me/<bot>?start=inv_…` that works once, expires after 48 hours and is stored only as a hash; whoever opens it first gets the role, so owners can be added by ID only. The owner is notified of every accepted invitation and can revoke it from the message. Each member has a card with a photo, sales for 1, 7 or 30 days (revenue, paid bills, average, tips, unpaid, top items, recent orders), disable and delete. Disabling removes access at once and keeps the sales history.

**Guests** (owner, **Админ → Кто может заказывать сам**). Three modes: anyone; only from the QR in the café (switching to it rotates the guest and counter-screen links); self-order off. A guest recognised by signed Telegram data may hold two unpaid bills and can be blocked. Guests in a plain browser cannot be identified, so for them only the per-address rate limit and the café-wide cap of 40 unpaid self-orders apply.

**Paying from one phone.** The bill screen offers the wallet link and one-tap copy of address, amount and memo; the QR for a second device is behind a toggle. «Мои заказы» lists this device's recent orders using the per-order keys already issued to it.

## Testing

Run `npm test`. The default suite uses local fixtures for request parsing, payment states, role checks, Telegram authentication, guest isolation and wallet data. The opt-in `LIVE=1 npm test` connectivity test only checks a node, **not a payment**.

Payment states (partial payment, mempool, confirmations, late and over-payment) are covered by tests that feed notes into a test-only provider double; there is no way to trigger them from the UI.

**Testnet acceptance:** issue two same-value bills, verify distinct addresses, pay only the first in TAZ and confirm only that bill closes. Compare the payer's TXID, the fresh wallet report and an independent testnet source. Check shielded amount and memo locally. A mock receipt, network ping or QR image cannot substitute for this check.

## Limitations

- No completed end-to-end TAZ payment is documented yet. This is a testnet prototype, not a mainnet checkout.
- Without a synced view-only wallet and `zcash-devtool` the till cannot issue bills: there is intentionally no offline or simulated mode for judges.
- Confirmation dates in migrated historical payment rows are estimates based on the first observation; newly confirmed payments record when the till observed confirmation.
- A delayed sync, stale rate or unavailable wallet may delay settlement or block a new bill. A wallet snapshot is not independent proof of finality.
- The café service is single-shop and needs persistent local storage. Refunds require manual review; the till cannot sign transactions.
- ZecBrew is a testnet technical prototype — **not** a fiscal cash register (ККМ / ОФД) and **not** tax or legal advice. Whether ZEC can be accepted for goods or services depends on local law.
- The legacy RPC path is separate from the per-invoice devtool flow. A local role selector is for trusted loopback testing only, not staff authentication in production.

## Demo

- **Video:** not recorded yet. [2:45 recording plan and submission checklist](docs/DEMO-SCRIPT.md).
- **Application:** run locally per [Running](#running). The former Serverless simulation bot is retired and must not be used as evidence.
- **Testnet TXID:** pending. After an independently confirmed TAZ payment and permission to disclose it, replace this line with the full 64-hex TXID, UTC date, block height and verified testnet explorer link. Do not publish private wallet details or a simulated ID.
