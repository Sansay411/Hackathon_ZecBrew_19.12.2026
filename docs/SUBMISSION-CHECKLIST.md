# ZecBrew · чек-лист подачи (Zcash Build Weekend, дедлайн 20.12.2026 23:59 UTC+5)

Репозиторий: https://github.com/Sansay411/Hackathon_ZecBrew_19.12.2026 · Категория: **Payments, Finance & Commerce** · Сценарий видео: [DEMO-SCRIPT.md](DEMO-SCRIPT.md)

## 1. Ручные действия по порядку

1. [ ] **Обозреватель.** Открой в браузере обе ссылки и сверь блок (автоматическая проверка 20.12 получила HTTP 429, поэтому только вручную):
   - https://testnet.cipherscan.app/tx/04a7f032f0927859a54435302ae4d458d59761155b3b126675459079db30aae0 — ожидается блок **4765305**
   - https://testnet.cipherscan.app/tx/dddacb2b4c458a260157ddc520b7123388016c5215e984ad6bd462a5739f12f3 — ожидается блок **4765390**

   Сумму (`0.0029 TAZ` = 290000 zat) и memo shielded-перевода обозреватель не показывает; они проверены локально `npm run telegram:check -- --tx <TXID>` (tip 4765664). Если блок не совпал — исправь README → Demo и README.ru → Демо.
2. [ ] **iPhone, Telegram.** Ссылка-приглашение: владелец → **Управление → Команда** → новый сотрудник без Telegram ID, выбрать должность → ссылка `t.me/<bot>?start=inv_…` открывается на другом аккаунте один раз, второй раз — нет. Самозаказ: «Оплата с этого телефона» → кнопки **Адрес / Сумма / Memo** копируют значения (вставить в кошелёк и сверить), «Показать QR (для другого телефона)» раскрывает QR, «Мои заказы» показывает заказ.
3. [ ] **Видео** по [DEMO-SCRIPT.md](DEMO-SCRIPT.md), ≤ 3:00 (план 2:55), субтитры — [VIDEO-SUBTITLES.md](VIDEO-SUBTITLES.md). Перед публикацией просмотри кадры: нет UFVK, токенов, полных адресов, `inv_…`, URL самозаказа, Telegram ID, телефонов.
4. [ ] **Опубликуй видео** в теме https://t.me/zcashkz/595 (текст — раздел 3 ниже), скопируй ссылку **на сообщение** (`https://t.me/zcashkz/595/…`), открой её с другого аккаунта.
5. [ ] **URL видео в README:** замени `<VIDEO_URL>` в `README.md` → раздел `## Demo`, строка `- **Video:** …` и в `README.ru.md` → раздел `## Демо`, строка `- **Видео:** …`. Убери там же слова «not recorded yet» / «ещё не записано».
6. [ ] **Git:**
   ```sh
   git status --short
   git diff
   npm.cmd test                # без npm ci: не трогать node_modules под живым ботом
   git add README.md README.ru.md docs/ scripts/tg-build.mjs test/guest-ui-hardening.test.js test/miniapp.test.js web/customer.css web/customer.js web/customer-i18n.js web/customer-studio.css web/ui/app.css web/ui/studio.css
   git commit -m "Submission docs, two testnet TXIDs, narrow-screen CSS fixes"
   git push
   git status --short          # должно быть пусто
   git rev-parse --verify "HEAD^{commit}"
   ```
   В diff не должно быть `env.testnet`, `env.telegram`, `.tgcloud/`, `data/`, UFVK, токенов, адресов `utest…`. Открой этот хеш на GitHub и сверь полностью. Любая правка после этого → новый хеш.
7. [ ] **Форма** https://buildz.cash/submit: GitHub, полный хеш коммита из шага 6, ссылка на видео из шага 4, адреса Luma всех участников, номер +7, категория Payments, Finance & Commerce, описание — раздел 2. Сохрани подтверждение. Одна заявка от команды.

## 2. Описание для buildz.cash/submit

**EN**

> ZecBrew is a Telegram café till for Kazakhstan that accepts Zcash on testnet (TAZ). The barista rings up a bill in tenge; the till locks the rate and shows a ZIP-321 QR with a fresh diversified Orchard address per bill, so two identical 900 ₸ orders are told apart by address, not amount. The server holds only a view-only UFVK in a zcash-devtool wallet — no seed or spending key; only the buyer's wallet signs. A read-only watch-mempool patch shows the payment within seconds, but revenue counts it only after a block (Orchard / Ironwood · NU6.3). Roles: barista, accountant (reconciliation with txid/pool/block, CSV, per-receipt JSON proof), owner (team with one-time 48h invites and positions, guest access modes). Guests can self-order and pay from one phone (one-tap address/amount/memo copy, "My orders"). Public site in RU / KZ / EN. There is no simulated payment mode.
>
> Two real testnet payments (900 ₸ / 0.0029 TAZ each, different diversified addresses), verified with `npm run telegram:check`:
> https://testnet.cipherscan.app/tx/04a7f032f0927859a54435302ae4d458d59761155b3b126675459079db30aae0 (block 4765305)
> https://testnet.cipherscan.app/tx/dddacb2b4c458a260157ddc520b7123388016c5215e984ad6bd462a5739f12f3 (block 4765390)
>
> Limitations: testnet prototype; not a fiscal register (not a KKM/OFD device) and not tax advice; live rate from external APIs; trusts a single lightwalletd. The project was started before the event; work done during 19–20 Dec and AI assistance (Claude, OpenAI Codex, Gemini/Antigravity, Devin) are disclosed in the README. MIT license.
> Repo: https://github.com/Sansay411/Hackathon_ZecBrew_19.12.2026

**RU**

> ZecBrew — касса кофейни в Telegram для Казахстана с оплатой Zcash в testnet (TAZ). Бариста выставляет счёт в тенге; касса фиксирует курс и показывает ZIP-321 QR с новым diversified Orchard-адресом на каждый счёт, поэтому два одинаковых заказа по 900 ₸ различаются по адресу, а не по сумме. На сервере только ключ просмотра UFVK в кошельке zcash-devtool — без сида и ключа траты; подписывает только кошелёк покупателя. Патч watch-mempool (только чтение) показывает платёж через секунды, но в выручку он попадает после блока (Orchard / Ironwood · NU6.3). Роли: бариста, бухгалтер (сверка по txid/пулу/блоку, CSV, JSON-доказательство по чеку), владелец (команда с одноразовыми приглашениями на 48 ч и должностями, режимы допуска гостей). Гость может заказать и оплатить с одного телефона (копирование адреса/суммы/memo в одно касание, «Мои заказы»). Сайт на RU / KZ / EN. Режима имитации оплаты нет.
>
> Два реальных testnet-платежа (по 900 ₸ / 0.0029 TAZ, разные diversified-адреса), проверены `npm run telegram:check`:
> https://testnet.cipherscan.app/tx/04a7f032f0927859a54435302ae4d458d59761155b3b126675459079db30aae0 (блок 4765305)
> https://testnet.cipherscan.app/tx/dddacb2b4c458a260157ddc520b7123388016c5215e984ad6bd462a5739f12f3 (блок 4765390)
>
> Ограничения: прототип в testnet; не фискальная касса (не ККМ/ОФД) и не налоговая консультация; живой курс из внешних API; доверие одному lightwalletd. Проект начат до события; работа 19–20 декабря и помощь ИИ (Claude, OpenAI Codex, Gemini/Antigravity, Devin) раскрыты в README. Лицензия MIT.
> Репозиторий: https://github.com/Sansay411/Hackathon_ZecBrew_19.12.2026

## 3. Post for t.me/zcashkz/595

Тот же текст — в [VIDEO-SUBTITLES.md](VIDEO-SUBTITLES.md). Замени `<VIDEO_URL>`; если видео прикреплено к самому посту, строку «Видео:» удали.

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
