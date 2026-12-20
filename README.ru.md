<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="web/assets/brand-light.svg">
  <img src="web/assets/brand.svg" width="320" alt="ZecBrew">
</picture>

**Касса кофейни в Telegram с оплатой shielded Zcash (testnet) — без терминалов и ключей траты.**

<p>
  <img src="https://img.shields.io/badge/Zcash-Build_Weekend_KZ-F4B728?style=flat-square&logo=zcash&logoColor=F4B728&labelColor=181411" alt="Zcash Build Weekend KZ">
  <img src="https://img.shields.io/badge/Пул-Ironwood_·_NU6.3-F4B728?style=flat-square&logo=zcash&logoColor=F4B728&labelColor=181411" alt="Ironwood NU6.3">
  <img src="https://img.shields.io/badge/Node.js-22.13%2B-3C372C?style=flat-square&logo=nodedotjs&logoColor=F4B728&labelColor=181411" alt="Node.js 22.13+">
  <img src="https://img.shields.io/badge/Telegram-Mini_App-3C372C?style=flat-square&logo=telegram&logoColor=F4B728&labelColor=181411" alt="Telegram Mini App">
  <img src="https://img.shields.io/badge/тесты-144_прошли-F4B728?style=flat-square&labelColor=181411" alt="144 теста прошли">
  <img src="https://img.shields.io/badge/ключи_траты-0-F4B728?style=flat-square&labelColor=181411" alt="0 ключей траты">
</p>

<p>
  <a href="README.md"><img src="https://img.shields.io/badge/README_(EN)-F4B728?style=flat-square&logo=zcash&logoColor=0B0A08" alt="README EN"></a>&nbsp;
  <a href="docs/DEMO-SCRIPT.md"><img src="https://img.shields.io/badge/Сценарий_видео-26231C?style=flat-square" alt="Сценарий видео"></a>&nbsp;
  <a href="docs/VIDEO-SUBTITLES.md"><img src="https://img.shields.io/badge/Субтитры_EN_·_RU-26231C?style=flat-square" alt="Субтитры EN / RU"></a>&nbsp;
  <a href="docs/SUBMISSION-CHECKLIST.md"><img src="https://img.shields.io/badge/Чек--лист_подачи-26231C?style=flat-square" alt="Чек-лист подачи"></a>&nbsp;
  <a href="docs/TESTNET.md"><img src="https://img.shields.io/badge/Настройка_testnet-26231C?style=flat-square" alt="Настройка testnet"></a>
</p>

<img src="docs/readme-hero.webp" width="840" alt="ZecBrew — касса кофейни с оплатой shielded ZEC">

</div>

---

Категория: **Payments, Finance & Commerce**. Лицензия: [MIT](LICENSE).

**Демо-режима и имитации оплаты больше нет.** Заказ становится «Оплачено», только когда view-only кошелёк кассы расшифровал ноту **Orchard / Ironwood (NU6.3)** в Zcash testnet и она набрала нужные подтверждения. Сервер не запускается с `PAYMENT_PROVIDER=mock`: этот класс остался только как тестовый двойник для `npm test` (`NODE_ENV=test`).

После запуска: публичный сайт (`RU | KZ | EN`, блоки `#beyond` — то же ядро для ивентов и студий — и `#accounting` — честные учётные и правовые границы) — [localhost:3001](http://localhost:3001), касса и Mini App — [localhost:3001/app](http://localhost:3001/app) (вкладки Меню, Счёт, Заказы, Zcash, Выручка, Управление).

## Как это работает с Zcash

1. **Счёт.** Касса фиксирует курс в счёте и строит [ZIP-321](https://zips.z.cash/zip-0321) URI (`src/zcash/zip321.js`): адрес, сумма (округляется вверх до 1000 затоши) и memo с кодом заказа в base64url. Base64url — не шифрование: memo прочитает любой, кто отсканировал QR.
2. **Свой адрес на каждый счёт.** View-only кошелёк `zcash-devtool`, созданный из UFVK кассы, выдаёт новый diversified Orchard-адрес на каждый счёт (`src/zcash/diversified.js`). Поэтому два одинаковых счёта по 900 ₸ различаются по адресу, а не по сумме. После NU6.3 платёж на такой адрес оседает в пуле Ironwood; касса учитывает оба пула.
3. **Только ключ просмотра.** На сервере только UFVK: перед выдачей адреса касса проверяет, что в кошельке ровно один импортированный аккаунт **без ключа траты** (`has_spend_key = 0`). Сид и ключ траты серверу не нужны; подписывает только кошелёк покупателя.
4. **Видно сразу, засчитано после блока.** Касса синхронизируется с lightwalletd (`testnet.zec.rocks:443`) и расшифровывает ноты локально. С нашим патчем `zcash-devtool wallet watch-mempool` ([tools/zcash-devtool-watch-mempool.patch](tools/zcash-devtool-watch-mempool.patch), только чтение, `src/zcash/mempool.js`) перевод виден через секунды: касса показывает «Ждём подтверждения сети», экран гостя — «Платёж в сети». В выручку платёж попадает только после блока. Без патча касса видит платёж после блока.
5. **Сверка.** **Выручка → Сверка с Zcash**: `txid`, пул (`Ironwood · NU6.3` / `Orchard`), сумма, блок и подтверждения по свежему снимку кошелька. Выгрузки: **Выручка CSV**, **Сверка CSV**, а на оплаченном чеке — кнопка «Доказательство по этому чеку · JSON» (`GET /api/report/proof.json?order_id=<id>`, только владелец и бухгалтер; без кода заказа, memo, адресов и ключа). Даже очищенный чек связывает точную сумму с TXID: передавай его только с согласия.

## Как проверить платёж в testnet

Пройди [пошаговую настройку](docs/TESTNET.md) в новом окне. Нужны Node.js 22.13+, отдельная база, `env.testnet`, исполняемый файл `zcash-devtool` и ключ **просмотра** (UFVK) тестовой кассы. Не добавляй UFVK в Git: он раскрывает историю кошелька. В PowerShell используй `npm.cmd` вместо `npm`.

```powershell
npm.cmd ci
npm.cmd run testnet:network
```

После заполнения локального `env.testnet` запускай по одной команде, останавливаясь при любой ошибке:

```powershell
npm.cmd run testnet:init
npm.cmd run testnet:check
npm.cmd run testnet
```

- Дождись синхронизации, затем создай два счёта по одному эспрессо. При фиксированном курсе из шаблона (`ZEC_RATE=100000` ₸ за TAZ) каждый счёт на 900 ₸ запросит 0,009 TAZ. Если `ZEC_RATE` пуст, касса берёт медиану живых котировок ZEC (CoinGecko, Binance, Kraken; USD→₸ через open.er-api.com) и не выставляет счёт без свежего курса. У TAZ нет рыночной стоимости. Два записанных платежа ниже запросили 0,0029 TAZ за 900 ₸; ориентируйся на сумму в счёте. Адреса двух счетов должны отличаться.
- Сканируй свежий стилизованный QR (`src/qr-art.js`, тот же ZIP-321 URI) **первого** счёта отдельным кошельком с поддержкой TAZ (Orchard / Ironwood и ZIP-321). Обычную версию Zashi/Zodl не считай тестовой, если нет явного режима testnet.
- Проверь адрес, сумму и memo. Перевод TAZ подтверждает покупатель. Первый заказ должен стать оплаченным, второй — остаться открытым до своей оплаты. При задержке не отправляй платёж повторно.
- После статуса «Оплачено» в другом чистом окне выполни `npm.cmd run testnet:check -- --tx <TXID>` для локальной кассы или `npm.cmd run telegram:check -- --tx <TXID>` для Telegram-кассы (64 hex-символа без скобок).

## Команда, допуск гостей и оплата с телефона

- **Команда (`Управление → Команда`, в узкой панели вкладка «Админ»):** анкеты сотрудников с ролью, **должностью** (список: Бариста, Старший бариста, Кассир, Управляющий, Бухгалтер или своя), телефоном и заметкой; фото, статистика за 1/7/30 дней, отключение и удаление. Без Telegram ID касса выдаёт одноразовую ссылку-приглашение `t.me/<bot>?start=inv_…` на 48 часов (в БД хранится только хеш); владельца можно добавить только по Telegram ID.
- **Допуск гостей (`Управление → Кто может заказывать сам`):** три режима (`Все` / `Только со столика` с ротацией ссылок / `Выключен`), до 2 неоплаченных счетов на гостя из Telegram и блокировка; для браузера — ограничение по адресу и общий лимит 40 неоплаченных самозаказов.
- **Самозаказ с одного телефона (`mode=order`):** 3 шага оплаты, ссылка/открытие в кошельке и кнопки `Адрес / Сумма / Memo` в одно касание; QR убран под переключатель «Показать QR (для другого телефона)», на экране стойки он остаётся большим. «Мои заказы» — список заказов этого устройства по ключам, которые сервер уже выдал гостю. На сайте `/` и экране гостя `/customer` работает общий переключатель **`RU | KZ | EN`** (`zb.site.lang`, `web/customer-i18n.js`).

## Telegram (`npm run telegram`)

Серверный вариант на Express и grammY. В приватном `env.telegram` (в `.gitignore`) задаются `BOT_TOKEN`, `OWNER_TG_IDS` и при наличии `ZECBREW_TGCLOUD_TOKEN`. Команда `npm.cmd run telegram` поднимает `cloudflared`, обновляет стабильный адрес Mini App (`web/tg-boot.js` обращается к локальной кассе через туннель, чтобы работали цвета полос Telegram и кнопка «Назад») и запускает кассу с ботом на `127.0.0.1`. При потере туннеля касса и бот завершаются вместе; команду нужно запустить заново. Для них и `telegram:check` используется `TELEGRAM_DB_PATH` (по умолчанию `./data/telegram.db`), а не база локальной кассы. Для сборки экранов **без публикации**: `npm.cmd run telegram:build -- --api-url https://till.example --out <новая-пустая-папка>`. Часовой пояс отчётности задаёт `SHOP_TIME_ZONE` (по умолчанию `Asia/Almaty`). Постоянное развёртывание описано в [основном README → Running](README.md#running).

## Тесты

`npm.cmd test` — локальные фикстуры: разбор запросов, состояния оплаты, роли, авторизация Telegram, изоляция гостей, данные кошелька. Состояния (частичная оплата, мемпул, подтверждения, поздняя и переплата) проверяются через тестовый двойник провайдера; из интерфейса их вызвать нельзя. `LIVE=1 npm test` проверяет только связь с узлом, **не платёж**.

## Учёт, правовые границы и ограничения

- Прототип в сети Zcash testnet (`TAZ`), не касса для mainnet. Показывает фиксацию курса `₸ → ZEC`, расчёт курсовой разницы (`fx_diff`), разделение ролей и view-only сверку через UFVK.
- **Не является** фискальной кассой (ККМ / ОФД) и **не является** налоговой или юридической консультацией. Можно ли принимать ZEC за товары и услуги, решает местное право.
- Без синхронизированного view-only кошелька и `zcash-devtool` касса не выставляет счета: офлайн- и демо-режима нет.
- Живой курс зависит от внешних API (CoinGecko, Binance, Kraken, open.er-api.com); фиксированный `ZEC_RATE` — удобство для теста, не рыночная цена.
- Касса доверяет одному lightwalletd и не запускает полный узел; снимок кошелька — не независимое доказательство финальности. Возвраты — вручную: касса не умеет подписывать транзакции. Одна кофейня, нужна постоянная локальная база.

## Демо

- **Видео:** `<VIDEO_URL>` — ещё не записано; после публикации в [t.me/zcashkz/595](https://t.me/zcashkz/595) замени плейсхолдер здесь и в [README → Demo](README.md#demo). Сценарий: [docs/DEMO-SCRIPT.md](docs/DEMO-SCRIPT.md).
- **Testnet TXID:** два подтверждённых платежа (`Ironwood · NU6.3`, по 900 ₸ / `0.0029 TAZ` на разные diversified-адреса с разными memo, проверены через `npm run telegram:check -- --tx <TXID>` на tip `4765664`):
  1. `04a7f032f0927859a54435302ae4d458d59761155b3b126675459079db30aae0` — блок `4765305`, `output_index: 0` — https://testnet.cipherscan.app/tx/04a7f032f0927859a54435302ae4d458d59761155b3b126675459079db30aae0
  2. `dddacb2b4c458a260157ddc520b7123388016c5215e984ad6bd462a5739f12f3` — блок `4765390`, `output_index: 1` — https://testnet.cipherscan.app/tx/dddacb2b4c458a260157ddc520b7123388016c5215e984ad6bd462a5739f12f3
- Обозреватель показывает включение транзакции, но **не** получателя, сумму и memo shielded-перевода; их касса проверила локально ключом просмотра.

## Команда, ИИ и история разработки

**Артём (Sansay)** — сценарий кофейни, требования к продукту, визуальное направление и ревью интерфейса.

Значительную часть сервера, Mini App, адаптеров Zcash, тестов, ассетов и документации сгенерировали ИИ-инструменты: **Claude (Anthropic)**, **OpenAI / Codex** (код и картинки: фото меню и анимации в `web/assets/gen`, все запросы — в [web/assets/gen/MANIFEST.md](web/assets/gen/MANIFEST.md); иконка и логотип — по запросам из `web/assets/icon-prompts.json`; студийные фото в `web/assets/studio`), **Google Gemini / Antigravity** (3D-рендеры кафе, метки пулов, JSON-доказательство, переключатель `RU / KZ / EN`, блоки `#beyond` / `#accounting`). Финальную сверку README и `docs/` и [чек-лист подачи](docs/SUBMISSION-CHECKLIST.md) выполнил **Devin (Cognition)** — только документация. Подробности по файлам — в [README → Team](README.md#team).

Проект начат до Zcash Build Weekend: всё до коммита `83ed1aa` (17 декабря) сделано до события (касса, QR и наблюдатель, гости и Telegram, интеграция с testnet, сверка, тесты, документация). 19–20 декабря: удаление всех симуляций оплаты, новая светлая касса и сайт, студийный макет, патч watch-mempool, команда и приглашения, допуск гостей, оплата с одного телефона, JSON-доказательство, сайт `RU | KZ | EN`, выбор должности, два реальных testnet-платежа. Полный список по коммитам — в [README → Team](README.md#team). Шрифты — SIL OFL 1.1 ([web/assets/FONTS.md](web/assets/FONTS.md)), npm-зависимости — MIT, `zcash-devtool` (MIT/Apache-2.0) не вендорится, в репозитории только наш патч.
