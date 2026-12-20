# ZecBrew — Video Script & Subtitles (2:45, EN + RU)

> For `buildz.cash` submission (`https://t.me/zcashkz/595`). Max duration: **3:00**.
> Record ONLY the real local testnet checkout (`npm.cmd run testnet` / `npm.cmd run telegram`). Never show seeds, UFVK, tokens, full self-order URLs, or personal data. Blur QR codes & full addresses when editing if needed.

| Time | Visual on screen | Voiceover / RU subtitle | EN subtitle |
|---|---|---|---|
| **0:00–0:08** | Tight hero hook on `localhost:3001` or split coffee shot: two identical espressos `900 ₸`. | «Два гостя заказали одинаковый эспрессо по 900 тенге. Как кофейне понять, кто оплатил — не раскрывая выручку и не отдавая серверу ключи?» | “Two guests order the exact same 900 ₸ espresso. How does the café know who paid — without exposing revenue or handing spending keys to a server?” |
| **0:08–0:18** | Show `ZecBrew` logo + live height indicator (`Testnet · block ...`) + architecture slide/Mermaid diagram. | «Это ZecBrew — касса в Telegram без симуляций. Реальный Zcash testnet, view-only UFVK, поддержка Orchard и Ironwood (NU6.3).» | “This is ZecBrew — a Telegram café till with zero simulation. Real Zcash testnet, view-only UFVK, Orchard and Ironwood (NU6.3) support.” |
| **0:18–0:42** | Open Till / Mini App (`/app`) → ring up espresso `900 ₸` → receipt prints out of slot with styled ZIP-321 QR. | «Бариста пробивает заказ в тенге. Курс фиксируется на 15 минут. Касса выдаёт новый приватный адрес и стилизованный ZIP-321 QR с суммой и memo.» | “The barista rings up the drink in tenge. The rate locks for 15 minutes. The till issues a fresh shielded receiver and a styled ZIP-321 QR with amount and memo.” |
| **0:42–0:58** | Create a **second** identical espresso (`900 ₸`); privately compare both full addresses, then show only masked suffixes. Network prefixes are expected to match. | «Создадим второй такой же эспрессо. У каждого счёта свой адрес — две одинаковые суммы не путаются.» | “We create a second identical espresso. Every invoice gets its own address — matching amounts never collide.” |
| **0:58–1:25** | Buyer's separate testnet wallet scans QR / pastes link (`utest1...`, `TAZ`, `0.009`). Blur unrelated history. Approve once. | «Покупатель проверяет тестовую сеть, адрес и сумму, затем сам подписывает перевод в своём кошельке. У сервера нет ключа траты.» | “The buyer checks testnet, recipient, and amount, then signs in their own wallet. The server holds no spending key.” |
| **1:25–1:48** | If waiting for a block, insert clean cut card: `Прошло N минут / N minutes later`. First bill flips to «Оплачено», receipt prints with pool & `txid`, second bill stays open. | «Касса синхронизируется с lightwalletd и локально расшифровывает входящую ноту. Первый заказ закрылся сам; второй ждёт свою оплату.» | “The till syncs with lightwalletd and decrypts the incoming note locally. The first bill closes automatically; the second stays open.” |
| **1:48–2:15** | Switch to **Бухгалтер → Выручка → Сверка**: show `Ironwood · NU6.3` / `Orchard`, block height, `Сверка CSV` & `Сверка JSON`. Then run `npm.cmd run testnet:check -- --tx <TXID>` for local bills or `npm.cmd run telegram:check -- --tx <TXID>` for Telegram bills in terminal (no secrets visible!). | «Бухгалтер сверяет txid, пул и высоту блока с цепочкой и выгружает CSV или очищенный JSON без ключей и memo. Команда проверки подтверждает точное совпадение выхода.» | “The accountant reconciles txid, pool, and block height, exporting CSV or sanitized JSON without keys or memos. The CLI verifier confirms an exact output match.” |
| **2:15–2:32** | Show guest phone checkout (`mode=order`: one-tap `Адрес / Сумма / Memo`, collapsible QR, «Мои заказы») + Owner **Команда → invite link**. | «Для гостя со своего телефона — копирование адреса, суммы и memo в один тап. Для владельца — роли, приглашения на 48 часов и допуск гостей.» | “For phone self-order: one-tap copy of address, amount, and memo. For owners: roles, 48-hour one-time invites, and guest access controls.” |
| **2:32–2:45** | Public site (`RU | KZ | EN` quick toggle) → `#beyond` & `#accounting` disclaimer card. | «Одно view-only ядро для кофейни, ивентов и студий. Честно: это testnet-прототип, не фискальная касса, и он доверяет одному lightwalletd.» | “One view-only core for cafés, events, and studios. Honestly: this is a testnet prototype, not a fiscal register, trusting a single lightwalletd.” |

## Telegram Submission Post Template (`t.me/zcashkz/595`)

```text
ZecBrew — приватная касса кофейни в Telegram на реальном Zcash Testnet (Orchard / Ironwood NU6.3)

Категория: Payments, Finance & Commerce
• Без симуляций: view-only UFVK (zcash-devtool + lightwalletd), ключи траты на сервере не хранятся.
• Отдельный diversified-адрес и ZIP-321 QR на каждый счёт — два одинаковых заказа не путаются.
• Роли: Бариста, Бухгалтер (CSV + очищенный JSON сверки), Владелец (команда, приглашения, допуск гостей).
• Самозаказ с телефона (оплата в 1 тап: ссылка / адрес / сумма / memo, «Мои заказы») и сайт на RU / KZ / EN.

GitHub: https://github.com/Sansay411/Hackathon_ZecBrew_19.12.2026
Testnet TXID: <INSERT_REAL_64_HEX_TXID_OR_PENDING>
```
