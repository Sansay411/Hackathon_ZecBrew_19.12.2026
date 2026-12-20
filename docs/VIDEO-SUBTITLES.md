# ZecBrew — Video Script & Subtitles (2:55, EN + RU)

> For `buildz.cash` submission (`https://t.me/zcashkz/595`). Max duration: **3:00**. Timecodes match [DEMO-SCRIPT.md](DEMO-SCRIPT.md) scene by scene.
> Record ONLY the real testnet checkout (`npm.cmd run testnet` / `npm.cmd run telegram`); there is no simulated payment mode. Never show seeds, UFVK, tokens, full self-order / counter / `inv_…` links, Telegram IDs or personal data. Blur QR codes and full recipient addresses when editing (keep only a short suffix).
> Show the TAZ amount exactly as the bill issued it (the recorded payments: 900 ₸ = `0.0029 TAZ`; with the template's fixed `ZEC_RATE=100000` it would be `0.009 TAZ`).

| Time | Visual on screen | Voiceover / RU subtitle | EN subtitle |
|---|---|---|---|
| **0:00–0:10** | Till with ₸ prices: two identical espressos `900 ₸`. | «Два гостя заказали одинаковый эспрессо за 900 тенге. Как кофейне понять, кто из них оплатил, не отдавая серверу ключи от денег?» | “Two guests order the same 900 ₸ espresso. How does the café know who paid — without giving a server the keys to its money?” |
| **0:10–0:20** | Header `Testnet` + block height; **Zcash** tab (view-only wallet synced). | «Это ZecBrew — касса в Telegram на настоящем Zcash testnet. Без симуляций: оплата засчитывается только по расшифрованной ноте.» | “This is ZecBrew — a Telegram café till on real Zcash testnet. No simulation: a payment counts only once its note is decrypted.” |
| **0:20–0:45** | Barista: espresso → «Выставить счёт». TAZ amount, rate and expiry («Детали платежа»), styled ZIP-321 QR. | «Цена в тенге фиксируется в счёте. Покупатель получает QR: адрес, сумма и код заказа в memo.» | “The tenge price is locked into the bill. The buyer gets a QR with the address, amount and order code in the memo.” |
| **0:45–1:00** | Second identical `900 ₸` bill: same amount, different address — show only short suffixes of both. | «Второй счёт — та же сумма, но свой diversified-адрес. Касса различает счета по адресу, а не по сумме.» | “A second bill: same amount, its own diversified address. The till tells bills apart by address, not by amount.” |
| **1:00–1:20** | Buyer's separate testnet wallet: network, address, amount, memo; buyer approves once. Then **Zcash** tab («Ключ просмотра — Настроен на сервере») or `npm run testnet:check` output. | «Подписывает только кошелёк покупателя. На сервере лишь ключ просмотра UFVK — ключа траты нет, касса не может потратить средства.» | “Only the buyer's wallet signs. The server holds just the UFVK viewing key — no spending key, so the till cannot spend funds.” |
| **1:20–1:45** | Within seconds: till «Ждём подтверждения сети», guest screen «Платёж в сети» (0 confirmations). After the block: «Оплачено», receipt «Пул Ironwood · NU6.3 · блок …», txid. The second bill closes only with its own payment. | «Watch-mempool показывает перевод ещё до блока, но в выручку он попадает только после подтверждения. Пул — Ironwood, NU6.3. Второй счёт ждёт свою оплату.» | “Watch-mempool shows the transfer before the block, but revenue counts it only after confirmation. Pool: Ironwood, NU6.3. The second bill waits for its own payment.” |
| **1:45–2:10** | Accountant: **Выручка → Сверка с Zcash** (txid, pool, block, confirmations), **Сверка CSV**; on the paid bill «Доказательство по этому чеку · JSON». Terminal, no secrets: `npm run telegram:check -- --tx <TXID>` (or `testnet:check`). | «Бухгалтер сверяет txid, пул и блок со снимком кошелька. JSON — только по выбранному чеку, без кода заказа, memo и адресов. Сумму и memo мы проверили локально ключом просмотра, а не через обозреватель.» | “The accountant matches txid, pool and block against the wallet snapshot. The JSON covers one selected receipt — no order code, memo or addresses. Amount and memo were checked locally with the viewing key, not via an explorer.” |
| **2:10–2:35** | Guest phone: self-order, «Оплата с этого телефона», `Адрес / Сумма / Memo` copy buttons, QR behind a toggle, «Мои заказы». Owner: **Управление → Команда** → invite with a **position** picker → one-time 48-hour link (blurred). | «Гость платит с одного телефона: адрес, сумма и memo копируются в одно касание, заказы видны в „Мои заказы“. Владелец приглашает сотрудника с ролью и должностью — ссылка одноразовая, на 48 часов.» | “A guest pays from one phone: address, amount and memo copy in one tap, orders stay in ‘My orders’. The owner invites staff with a role and position — a one-time, 48-hour link.” |
| **2:35–2:55** | Public site `localhost:3001`: `RU | KZ | EN` switcher → `#beyond` → `#accounting`. | «То же view-only ядро подходит ивентам и студиям. Честно: это прототип на testnet, не фискальная касса ККМ/ОФД; курс берётся из внешних источников, касса доверяет одному lightwalletd.» | “The same view-only core fits events and studios. Honestly: a testnet prototype, not a fiscal register; the rate comes from external sources and the till trusts a single lightwalletd.” |

## Telegram Submission Post Template (`t.me/zcashkz/595`)

Same text as in [SUBMISSION-CHECKLIST.md](SUBMISSION-CHECKLIST.md#post-for-tmezcashkz595). Replace `<VIDEO_URL>` before posting.

```text
ZecBrew — касса кофейни в Telegram с оплатой Zcash (testnet)
Категория: Payments, Finance & Commerce

• Только настоящий Zcash testnet: заказ становится «Оплачено» лишь после расшифровки ноты view-only кошельком (UFVK). Ключа траты на сервере нет, симуляции оплаты нет.
• Свой diversified-адрес и ZIP-321 QR на каждый счёт — два одинаковых счёта по 900 ₸ не путаются.
• Watch-mempool: перевод виден через секунды, в выручку попадает после блока (Orchard / Ironwood · NU6.3).
• Роли: бариста, бухгалтер (сверка, CSV, JSON-доказательство по чеку), владелец (команда, приглашения с должностью, допуск гостей).
• Оплата с одного телефона (Адрес / Сумма / Memo в одно касание, «Мои заказы»), сайт RU | KZ | EN.
• Прототип на testnet, не фискальная касса (не ККМ/ОФД).

Видео: <VIDEO_URL>
GitHub: https://github.com/Sansay411/Hackathon_ZecBrew_19.12.2026
Testnet TXID (Ironwood · NU6.3, 2 × 900 ₸ / 0.0029 TAZ на разные diversified-адреса):
https://testnet.cipherscan.app/tx/04a7f032f0927859a54435302ae4d458d59761155b3b126675459079db30aae0 (block 4765305)
https://testnet.cipherscan.app/tx/dddacb2b4c458a260157ddc520b7123388016c5215e984ad6bd462a5739f12f3 (block 4765390)

EN: ZecBrew is a Telegram café till that accepts Zcash on testnet: one diversified address per bill, view-only UFVK (no spending key), mempool-to-block confirmation and accountant reconciliation. Testnet prototype, not a fiscal register.
```
