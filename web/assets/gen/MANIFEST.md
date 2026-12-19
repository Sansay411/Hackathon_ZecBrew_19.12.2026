# ZecBrew — сгенерированные ассеты (AI disclosure)

Все фотореалистичные изображения сгенерированы **OpenAI Codex CLI 0.171.0** (вход через ChatGPT), встроенный инструмент `image_gen` (модель изображений `gpt-image-2`), агентная модель Codex `gpt-6.1-sol`. Дата: 2026-12-19.
Запуск: `codex exec -s workspace-write --skip-git-repo-check -m gpt-6.1-sol -` через пакетный скрипт `gen_assets.py`, по одному запросу на картинку. Итог вписан в холст 1024×1024 (hero 1600×1000) через Pillow.
GIF собраны локально скриптом `make_gifs.py` (Python Pillow 12.2) из PNG от Codex: пар, падение монеты, искра и орбита нарисованы процедурно. Codex не выдаёт GIF напрямую.
WebP — конвертация Pillow, quality 82, method 6.

## Общий стиль (добавлялся к каждому запросу)

> Premium studio product photography, one consistent look across the whole set. Dark espresso background, gradient from #0a0807 to deep warm brown. Single warm amber spotlight from the top-left, soft rim light on the edges, shallow depth of field, subtle realistic steam only where the drink is hot. Matte dark charcoal ceramic cup on a matching matte dark saucer (or matching dark matte plate for food). No text, no logos, no people, no hands, no extra props or clutter, no glossy AI-render look, photorealistic. Subject centered with generous breathing room, three-quarter view from slightly above. Square 1024x1024.

## Изображения

| Файл | PNG | WebP | Размер | Запрос |
|---|---|---|---|---|
| `espresso.png` / `espresso.webp` | 1277 KB | 45 KB | 1024×1024 | A single shot of espresso with rich hazelnut crema in a small matte dark ceramic demitasse cup on its saucer. |
| `americano.png` / `americano.webp` | 1212 KB | 35 KB | 1024×1024 | A black americano coffee in a medium matte dark ceramic cup on its saucer, thin crema ring on the surface. |
| `cappuccino.png` / `cappuccino.webp` | 1345 KB | 53 KB | 1024×1024 | A cappuccino with thick velvety microfoam and a clean rosetta latte art in a matte dark ceramic cup on its saucer. |
| `latte.png` / `latte.webp` | 1303 KB | 37 KB | 1024×1024 | A caffe latte with a smooth tulip latte art in a slightly taller matte dark ceramic cup on its saucer. |
| `flatwhite.png` / `flatwhite.webp` | 1220 KB | 35 KB | 1024×1024 | A flat white with a small glossy heart latte art and thin microfoam in a small matte dark ceramic cup on its saucer. |
| `raf.png` / `raf.webp` | 1264 KB | 46 KB | 1024×1024 | A raf coffee: creamy pale vanilla-cream coffee with a smooth dense foam top, lightly dusted with a pinch of vanilla sugar, in a matte dark ceramic cup on its saucer. |
| `cocoa.png` / `cocoa.webp` | 1356 KB | 54 KB | 1024×1024 | A rich hot cocoa, deep brown and glossy, with a few shavings of dark chocolate on top, in a matte dark ceramic cup on its saucer. |
| `matcha.png` / `matcha.webp` | 1322 KB | 48 KB | 1024×1024 | A matcha latte, vivid but natural jade green with a delicate white-green latte art leaf, in a matte dark ceramic cup on its saucer. |
| `croissant.png` / `croissant.webp` | 1411 KB | 83 KB | 1024×1024 | One golden flaky butter croissant on a matte dark ceramic plate, visible laminated layers, a few crumbs. |
| `cheesecake.png` / `cheesecake.webp` | 1284 KB | 52 KB | 1024×1024 | One slice of classic New York cheesecake with a golden top and a crumbly biscuit base on a matte dark ceramic plate. |
| `hero.png` / `hero.webp` | 1746 KB | 54 KB | 1600×1000 | Wide landscape hero shot, 16:10 aspect ratio (1600x1000). A cappuccino with rosetta latte art in the matte dark ceramic cup on its saucer, placed in the right third of the frame. Dramatic visible amber spotlight beam falling from the top-left through faint haze onto the cup, gentle steam. The left half of the frame is empty dark negative space for a headline. Override the square format: this one must be landscape. |
| `coin.png` / `coin.webp` | 1400 KB | 87 KB | 1024×1024 | A single thick gold coin standing slightly tilted, color gold #f4b728, with an embossed stylised letter Z mark with horizontal bars through it in the center (cryptocurrency coin style), milled reeded edge, same amber top-left spotlight and rim light. No cup, no saucer. Plain dark espresso background. |

## Анимации (480×480)

| Файл | Размер | Кадры | Как сделано |
|---|---|---|---|
| `steam-loop.gif` | 1037 KB | 30 | `cappuccino.png` + процедурный пар, бесшовная петля 30 кадров × 70 мс |
| `paid.gif` | 622 KB | 26 | `coin.png` падает в `cappuccino.png`, тёплая вспышка; играет один раз и держит последний кадр |
| `syncing.gif` | 703 KB | 40 | чисто процедурно: янтарная орбита (#f4b728) и внутреннее кольцо на тёмном фоне, петля 40 × 40 мс |

Запросы на картинки шли на английском; служебная обёртка скрипта (путь сохранения, «скопируй PNG и проверь») в таблицу не включена.

## Использование в приложении (Claude, 19.12)

- `*.webp` меню: карточки кассы, Mini App и сайта (`web/ui/app.js`, `web/ui/site.js`).
- `hero.webp`: герой сайта. У исходника была белая рамка 4–7 px по краям; Claude обрезал её и пересохранил WebP (Pillow, quality 82). PNG не менялся и в репозиторий не входит.
- `coin.webp`: знак «Оплачено» в счёте. `syncing.gif`: состояние «Касса сверяется с сетью».
- `steam-loop.gif` и `paid.gif` пока не используются: пар уже есть на самих фото, а на `paid.gif` монету почти не видно.
- PNG-исходники лежат только локально (`.gitignore`).
