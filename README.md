# ZecBrew

**A café till for Kazakhstan on Zcash testnet** · Payments, Finance & Commerce · [По-русски](README.ru.md)

## Team

**Артём (Sansay)** defined the café workflow, product requirements and visual direction, and reviewed the interface through successive iterations. The project is in pre-event development.

**AI disclosure.** Claude and OpenAI coding assistants (including Codex) generated substantial parts of the server, Mini App, Zcash adapters, tests, visual assets and documentation. They also helped debug and revise the implementation. The software has not had an independent security audit.

**Development history.** All work in this snapshot predates the 19–20 December 2026 Build Weekend. This includes the till, QR and watcher (`f3d191e`), guest and Telegram flows (`5610404`), 3D assets, testnet integration, reconciliation, hardening, tests and documentation. No event-period changes have been made yet.

## Description

A barista rings up two espressos in tenge. Two customers can owe the same amount, so the till needs to identify **which bill** was paid, not just how much arrived. The testnet checkout assigns a receiving address to each bill. The buyer signs in their wallet; the café checks incoming payments without handling spending keys.

| Entry point | What you can try | Funds |
|---|---|---|
| [Public Telegram Mini App](https://t.me/ZecBrewDemoBot) | Personal practice order, split payment and receipt | Simulation only; no wallet |
| `npm run demo` | Local till, role switcher, guest display, self-order and reports | Mock provider; no transfer |
| `npm run testnet` | Local till and view-only wallet on Zcash testnet | Requires an actual TAZ transfer by the buyer; [evidence pending](#demo) |

The Express service keeps a shared SQLite ledger. A **barista** issues bills and follows current orders. An **accountant** reviews receipts and exports reports. The **owner** can also manage the menu and staff. The Telegram Serverless preview has its own per-user storage, not this ledger.

## Zcash Integration

1. **Request.** The till locks in the bill's conversion rate. [The encoder](src/zcash/zip321.js) rounds the requested amount up to the nearest 1,000 zatoshis and builds a [ZIP-321](https://zips.z.cash/zip-0321) URI. The QR contains a recipient, amount and a base64url-encoded memo with the order code. Base64url is not encryption: anyone who scans the QR can read it.
2. **Receive.** In `devtool` mode a dedicated [zcash-devtool](https://github.com/zcash/zcash-devtool) wallet, initialized from the café's Unified Full Viewing Key (UFVK), generates a diversified Orchard receiving address per bill. The buyer uses the **current invoice QR**, not the wallet's default address. No seed or spending key belongs on the server.
3. **Settle.** The [wallet adapter](src/zcash/devtool.js) synchronizes with lightwalletd at `testnet.zec.rocks:443`. The wallet decrypts incoming notes locally. The [watcher](src/zcash/watcher.js) and [order service](src/services/orders.js) match the recipient and count confirmed funds. With zero tolerance, a partial payment leaves the balance due; the full confirmed amount closes the bill. A matching amount alone cannot identify a devtool bill. A conflicting order code in the memo leaves the payment unmatched. If a later wallet snapshot loses a credited output, the [reconciliation logic](src/zcash/reconciliation.js) rechecks whether the bill is still covered.
4. **Reconcile.** In **Выручка → Сверка с Zcash**, the accountant or owner can compare the payment's TXID, amount and memo with the latest wallet snapshot. The report is also available through authenticated `GET /api/report` (`reconciliation.rows`). A stale snapshot cannot mark a payment as verified. An explorer can show transaction inclusion, **not** the shielded recipient, value or memo. Opening an explorer link discloses the TXID to that site.

**Privacy boundary.** Shielding protects transaction details on chain, not the café's database, the QR, the payer's screen or messages sent through Telegram. The operator controls the server and can read wallet history via the UFVK. Authorized staff can see order data; accounting reports contain sensitive payment details. Protect database files, backups, logs, exported CSVs, guest links and the viewing key. The server relies on its wallet sync and lightwalletd, which can observe transaction lookups. The till does not run an independent full node.

## Installation

Use **Node.js 22.13 or newer** with npm and built-in `node:sqlite`. From the directory containing [package.json](package.json):

```sh
npm ci
```

This installs Express, grammY, QRCode, three.js and build tooling from [the lockfile](package-lock.json). The external wallet CLI is not bundled. ZecBrew is [MIT-licensed](LICENSE). On Windows PowerShell use `npm.cmd` in place of `npm`. No account or wallet is needed for the local demo.

For testnet only, follow [the testnet setup](docs/TESTNET.md) for the external CLI, an isolated view-only wallet, network access and a **separate** testnet payer with TAZ. Check that the payer's build explicitly supports **testnet, Orchard and ZIP-321**. Do not assume a regular Zashi/Zodl installation supports TAZ.

## Running

**Local walkthrough.** Open a fresh PowerShell session. These overrides set a fixed example rate and a temporary in-memory database:

```powershell
$env:ZEC_RATE = '150000'
$env:DB_PATH = ':memory:'
npm.cmd run demo
```

On macOS/Linux: `ZEC_RATE=150000 DB_PATH=:memory: npm run demo`. Open [the till](http://127.0.0.1:3000). Use another browser window for the guest display or table QR link from the owner's settings. Never expose the development role switcher to a network. Stop with Ctrl+C and close this shell before changing modes.

**Local testnet.** Start in a clean shell and follow the [step-by-step guide](docs/TESTNET.md).

1. Run `npm run testnet:network` for a network-only check. Copy [env.testnet.example](env.testnet.example) to `env.testnet` only if absent.
2. Set `DEVTOOL_BIN` and the dedicated testnet `ZCASH_UFVK` privately. The launcher reads the starting address from the wallet if `ZCASH_ADDRESS` is empty. This is not the invoice address.
3. Keep `PAYMENT_PROVIDER=devtool`, `ZCASH_NETWORK=test`, at least one confirmation, zero tolerance and isolated storage for each café viewing key. Leave `BOT_TOKEN` empty for the local role switcher. Run these commands in order, stopping on any failure:

```sh
npm run testnet:init
npm run testnet:check
npm run testnet
```

Wait for wallet sync, then create a fresh bill. At the example rate of 100,000 ₸ per TAZ, one 900 ₸ espresso requests **0.009 TAZ**. On the buyer's device, check the test network, recipient, amount and memo before personally approving a TAZ transfer. Wait for sync and the configured confirmations. If a transaction was sent but the till has not updated, **do not pay twice**; check the wallet and synchronization first.

After settlement, open a second clean terminal in the project directory and run `npm run testnet:check -- --tx <TXID>` with the payer's full 64-hex transaction ID (replace the brackets too).

**Optional Telegram integration.** This is a persistent Node service. Never connect it to the Serverless preview bot.

1. On a persistent Node host, serve the Mini App and its API at the same public HTTPS origin (set `PUBLIC_URL` to the origin, with no path). Terminate TLS at the host or reverse proxy, and keep the raw Node port private. Configure a separate bot's `BOT_TOKEN`, `OWNER_TG_IDS` and `DEV_AUTH=0` privately. Do not expose local role switching. Use a distinct `DB_PATH` for each authentication mode, provider and network.
2. For TAZ, configure a view-only wallet and run the testnet preflight and launcher above on that host (`PAYMENT_PROVIDER=devtool`, `ZCASH_NETWORK=test`). Only the buyer's separate wallet signs and sends. A `mock` deployment stays a simulation, even though it opens in Telegram.
3. In a private chat with the Node bot, `/start` opens the guest or staff flow. `/order` gets the current self-order link and includes a browser fallback. Staff `/screen` provides the table QR and a separate private counter display. Share only the table QR with customers. A wallet link may need to be copied out of Telegram or scanned from a second screen. Use the current QR in the Mini App; an older chat photo can keep showing an outdated invoice.
4. Upgrading from an older shared-token build? The owner should select **Сменить ссылки** once and reprint the table QR.

For the separate Serverless preview, `npm run tg:build` prepares the bundle locally without publishing it.

## Testing

Run `npm test`. The default suite uses local fixtures for request parsing, payment states, role checks, Telegram authentication, guest isolation and wallet data. The opt-in `LIVE=1 npm test` connectivity test only checks a node, **not a payment**.

| Local demo step at the fixed rate above | Expected result |
|---|---|
| As **Бариста**, add two **Эспрессо** and issue one bill | 1,800 ₸ ÷ 150,000 = 0.012 mock ZEC |
| Choose **Внести половину** | 0.006 remains; the bill stays open |
| Choose **Внести остаток** and wait for confirmation | One paid bill, not two |
| Switch to **Бухгалтер → Выручка** | One 1,800 ₸ receipt. The barista does not have report access. |

**Testnet acceptance:** issue two same-value bills, verify distinct addresses, pay only the first in TAZ and confirm only that bill closes. Compare the payer's TXID, the fresh wallet report and an independent testnet source. Check shielded amount and memo locally. A mock receipt, network ping or QR image cannot substitute for this check.

## Limitations

- No completed end-to-end TAZ payment is documented yet. This is a testnet prototype, not a mainnet checkout.
- A delayed sync, stale rate or unavailable wallet may delay settlement or block a new bill. A wallet snapshot is not independent proof of finality.
- The café service is single-shop and needs persistent local storage. Refunds require manual review; the till cannot sign transactions.
- The legacy RPC path is separate from the per-invoice devtool flow. A local role selector is for trusted loopback testing only, not staff authentication in production.

## Demo

- **Video:** not recorded yet. [2:45 recording plan and submission checklist](docs/DEMO-SCRIPT.md).
- **Application:** [@ZecBrewDemoBot](https://t.me/ZecBrewDemoBot) is an interactive simulation, separate from the local testnet service.
- **Testnet TXID:** pending. After an independently confirmed TAZ payment and permission to disclose it, replace this line with the full 64-hex TXID, UTC date, block height and verified testnet explorer link. Do not publish private wallet details or a simulated ID.
