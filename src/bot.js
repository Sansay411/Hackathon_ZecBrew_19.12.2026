import { Bot, InlineKeyboard, InputFile } from 'grammy';
import QRCode from 'qrcode';
import { fileURLToPath } from 'node:url';
import { formatZec } from './zcash/zip321.js';
import * as screens from './display.js';
import { simulateDemoOrder } from './services/simulation.js';

const startOfDay = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); };

const html = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const itemText = i => html(`${i.emoji || ''} ${i.name}`.trim());
const safeError = e => [400, 404, 409, 429].includes(e?.status)
  ? String(e.message).slice(0, 180) : 'Не удалось выполнить действие. Проверьте заказы в кассе.';

const ROLE_NAME = { owner: 'владелец', barista: 'бариста', accountant: 'бухгалтер' };

export function money(v, fiat) {
  const sym = { kzt: '₸', usd: '$', rub: '₽', eur: '€' }[fiat] || fiat.toUpperCase();
  return `${Math.round(v).toLocaleString('ru-RU')} ${sym}`;
}

/**
 * Нативный режим кассы прямо в чате: инлайн-клавиатура с меню, корзина, QR-счёт.
 * Плюс кнопка, открывающая Mini App (полноценный интерфейс).
 */
export function createBot({ cafe, config, watcher, log = console, bot = new Bot(config.botToken),
  guestToken = screens.selfServiceToken }) {
  bot.use((ctx, next) => ctx.chat?.type === 'private' && ctx.from && !ctx.from.is_bot
    && ctx.from.id === ctx.chat.id ? next() : undefined);
  const activeOrder = (id, userId) => {
    if (!Number.isSafeInteger(Number(id)) || Number(id) <= 0) return null;
    const o = cafe.getOrder(Number(id));
    return o && (cafe.roleOf(userId) !== 'barista' || o.created_at >= startOfDay()) ? o : null;
  };
  const carts = new Map(); // chatId -> { messageId, items, busy }
  const canWebApp = !config.devAuth && config.publicUrl.startsWith('https://');
  const simulated = config.zcash.provider === 'mock';
  const unit = !simulated && config.zcash.network === 'test' ? 'TAZ' : 'ZEC';
  const mode = simulated ? 'Без списаний. Не отправляйте средства.'
    : unit === 'TAZ' ? 'Zcash Testnet · только TAZ, не отправляйте ZEC.' : 'Zcash Mainnet · реальные ZEC.';
  // A guest must never receive the countertop capability, even if guest links are unavailable.
  const guestUrl = () => canWebApp && guestToken
    ? `${config.publicUrl}/customer?t=${encodeURIComponent(guestToken(cafe))}&mode=order` : null;
  const fiat = config.fiat;

  const activeCart = async (ctx, next) => {
    const cart = carts.get(ctx.chat.id);
    if (!cart || cart.messageId !== ctx.callbackQuery.message?.message_id) {
      return ctx.answerCallbackQuery({ text: 'Эта корзина закрыта. Используйте /new.' });
    }
    if (cart.busy) return ctx.answerCallbackQuery({ text: 'Счёт уже создаётся.' });
    ctx.cart = cart;
    return next();
  };

  const appKeyboard = () =>
    canWebApp ? new InlineKeyboard().webApp('Открыть кассу', `${config.publicUrl}/`) : undefined;
  const guestKeyboard = url => new InlineKeyboard().webApp('Заказать кофе', url)
    .row().url('Открыть в браузере', url);
  const guestFlow = simulated
    ? 'Выберите напиток и пройдите пробную оплату без кошелька.'
    : 'Выберите напиток и получите счёт. Перевод подтверждается в вашем кошельке, а статус обновится в заказе.';

  function cartView(cart) {
    const menu = cafe.listMenu();
    const kb = new InlineKeyboard();
    let total = 0;
    for (const m of menu) {
      const q = cart.get(m.id) || 0;
      total += q * m.price_fiat;
      kb.text(`${m.emoji} ${m.name} · ${money(m.price_fiat, fiat)}${q ? `  ×${q}` : ''}`, `add:${m.id}`);
      if (q) kb.text('−', `sub:${m.id}`);
      kb.row();
    }
    if (total > 0) kb.text(`💳 Выставить счёт · ${money(total, fiat)}`, 'checkout').row().text('Очистить', 'clear');
    const lines = menu.filter((m) => cart.get(m.id)).map((m) => `${itemText(m)} × ${cart.get(m.id)}`);
    const text = lines.length
      ? `<b>Новый заказ</b>\n${lines.join('\n')}\n\nИтого: <b>${money(total, fiat)}</b>`
      : '<b>Новый заказ</b>\nВыберите напитки:';
    return { text, kb };
  }

  const roleGuard = (roles) => async (ctx, next) => {
    const role = cafe.roleOf(ctx.from?.id);
    if (roles.includes(role)) return next();
    if (ctx.callbackQuery) return ctx.answerCallbackQuery({ text: 'Недостаточно прав', show_alert: true });
    return ctx.reply('Недостаточно прав для этой команды.');
  };

  bot.command('start', async (ctx) => {
    const role = cafe.roleOf(ctx.from.id);
    const url = role ? (canWebApp ? `${config.publicUrl}/` : null) : guestUrl();
    const text = role ? 'Открыть кассу' : 'Заказать кофе';
    if (url) {
      // A shared menu button would send guests to the staff login. /start also renews a rotated link.
      await ctx.api.setChatMenuButton({
        chat_id: ctx.chat.id, menu_button: { type: 'web_app', text, web_app: { url } },
      }).catch(() => {});
    }
    if (!role) {
      return ctx.reply(
        `☕ <b>${html(config.cafeName)}</b>\n${mode}\n\n`
          + (url ? guestFlow : 'Попросите у баристы QR на столике.')
          + `\n\nДля сотрудников: ваш Telegram ID <code>${ctx.from.id}</code>.`,
        { parse_mode: 'HTML', reply_markup: url ? guestKeyboard(url) : undefined },
      );
    }
    const cmds = {
      barista: '/new — новый заказ\n/orders — заказы смены\n/screen — QR самозаказа',
      accountant: '/report — выручка за сегодня\n/report 7 — за 7 дней',
      owner: '/new — новый заказ\n/orders — заказы\n/screen — QR самозаказа\n/report — выручка\n/staff — сотрудники',
    }[role];
    await ctx.reply(
      `☕ <b>${html(config.cafeName)}</b>\n${mode}\nВы вошли как <b>${ROLE_NAME[role]}</b>.\n\n${cmds}`,
      { parse_mode: 'HTML', reply_markup: appKeyboard() },
    );
  });

  // Always issue the current URL; saved buttons may contain a rotated table token.
  bot.command('order', async ctx => {
    const url = guestUrl();
    if (!url) return ctx.reply('Попросите у баристы QR на столике.');
    return ctx.reply(`${mode}\n\n${guestFlow}`, { reply_markup: guestKeyboard(url) });
  });

  // ---------- Заказ в чате ----------
  bot.command('new', roleGuard(['owner', 'barista']), async (ctx) => {
    const items = new Map();
    const { text, kb } = cartView(items);
    const msg = await ctx.reply(text, { parse_mode: 'HTML', reply_markup: kb });
    carts.set(ctx.chat.id, { messageId: msg.message_id, items, busy: false });
  });

  bot.callbackQuery(/^(add|sub):(\d+)$/, roleGuard(['owner', 'barista']), activeCart, async (ctx) => {
    const [, op, idStr] = ctx.match;
    const id = Number(idStr);
    if (!cafe.listMenu().some(item => item.id === id)) {
      return ctx.answerCallbackQuery({ text: 'Меню изменилось. Соберите заказ заново: /new.' });
    }
    const cart = ctx.cart.items;
    const q = (cart.get(id) || 0) + (op === 'add' ? 1 : -1);
    if (q > 0) cart.set(id, Math.min(q, 99));
    else cart.delete(id);
    const { text, kb } = cartView(ctx.cart.items);
    await ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup: kb }).catch(() => {});
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery('clear', roleGuard(['owner', 'barista']), activeCart, async (ctx) => {
    ctx.cart.items.clear();
    const { text, kb } = cartView(ctx.cart.items);
    await ctx.editMessageText(text, { parse_mode: 'HTML', reply_markup: kb }).catch(() => {});
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery('checkout', roleGuard(['owner', 'barista']), activeCart, async (ctx) => {
    const cart = ctx.cart;
    if (!cart.items.size) return ctx.answerCallbackQuery({ text: 'Добавьте напиток.' });
    cart.busy = true;
    const items = [...cart.items].map(([id, qty]) => ({ id, qty }));
    // A wallet sync may outlive a Telegram callback. Acknowledge now, not after the side effect.
    await ctx.answerCallbackQuery().catch(() => {});
    let order;
    try {
      order = await cafe.createOrder({ items, baristaId: ctx.from.id, chatId: ctx.chat.id });
    } catch (e) {
      cart.busy = false;
      return ctx.reply(safeError(e));
    }
    if (carts.get(ctx.chat.id) === cart) carts.delete(ctx.chat.id);
    await ctx.deleteMessage().catch(() => {});
    if (!canNotify(order)) return;
    try {
      await sendInvoice(ctx.chat.id, order);
    } catch {
      await ctx.reply(`Счёт ${order.code} создан, но QR не доставлен. Откройте «Заказы» в кассе. Не создавайте второй счёт.`,
        { reply_markup: appKeyboard() });
    }
  });

  const activeInvoice = order => order.status === 'pending' && order.phase !== 'confirming'
    && Date.parse(order.expires_at) > Date.now();
  const payable = order => activeInvoice(order) && order.payment_ready !== false
    && typeof order.payment_uri === 'string' && order.payment_uri.startsWith('zcash:');
  function invoiceKeyboard(order) {
    if (!activeInvoice(order)) return { inline_keyboard: [] };
    const kb = new InlineKeyboard().text('Отменить', `cancel:${order.id}`);
    if (simulated) kb.text('🧪 Демо-оплата', `sim:${order.id}`);
    else if (canWebApp) kb.row().webApp('Проверить в кассе', `${config.publicUrl}/`);
    return kb;
  }
  async function invoiceImage(order) {
    // Replace, rather than duplicate, the original QR on a partial payment or confirmation.
    if (!payable(order)) return new InputFile(fileURLToPath(new URL('../web/assets/logo.png', import.meta.url)));
    const png = await QRCode.toBuffer(order.payment_uri, { margin: 4, width: 720 });
    return new InputFile(png, `${order.code}.png`);
  }
  async function sendInvoice(chatId, order) {
    // Payment availability can change between allocation and Telegram delivery.
    order = cafe.getOrder(order.id);
    if (order?.chat_id !== chatId || !canNotify(order)) return;
    const options = { parse_mode: 'HTML', protect_content: true, reply_markup: invoiceKeyboard(order) };
    const caption = invoiceCaption(order);
    const msg = simulated ? await bot.api.sendMessage(chatId, caption, options)
      : await bot.api.sendPhoto(chatId, await invoiceImage(order), { ...options, caption });
    cafe.setOrderMessage(order.id, chatId, msg.message_id);
    const latest = cafe.getOrder(order.id);
    if (latest && (latest.phase !== order.phase || latest.seen_zat !== order.seen_zat
        || payable(latest) !== payable(order))) await refresh(latest);
  }

  const HEAD = {
    awaiting: '⏳ <b>Ожидаем оплату</b>',
    underpaid: '⚠️ <b>Недоплата</b>',
    confirming: '🔄 <b>Платёж в сети, ждём подтверждения</b>',
    paid: '✅ <b>Заказ оплачен</b>',
    paid_late: '✅ <b>Оплачен после истечения счёта</b>',
    expired: '⌛ <b>Счёт истёк</b>',
    expired_partial: '⌛ <b>Счёт истёк с недоплатой — нужен возврат</b>',
    cancelled: '✖️ <b>Заказ отменён</b>',
    cancelled_paid: '✖️ <b>Отменён, но деньги пришли — нужен возврат</b>',
  };

  function invoiceCaption(order) {
    const lines = order.items.map((i) => `${itemText(i)} × ${i.qty}`).join('\n');
    const items = lines.length > 420 ? `Позиций: ${order.items.length}. Подробности в кассе.` : lines;
    const until = new Date(order.expires_at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    const open = order.status === 'pending';
    const conf = order.payments?.length ? Math.min(...order.payments.map((p) => p.confirmations)) : 0;
    return [
      `${HEAD[order.phase]} · <code>${order.code}</code>`,
      mode,
      '',
      items,
      '',
      `Сумма счёта: <b>${order.amount_zec} ${unit}</b> (${money(order.total_fiat, order.fiat)})`,
      `Курс: 1 ${unit} = ${money(order.rate, order.fiat)}${open ? `, зафиксирован до ${until}` : ''}`,
      order.seen_zat ? `Получено: <b>${order.seen_zec} ${unit}</b>` : '',
      order.phase === 'underpaid' ? `Осталось доплатить: <b>${order.remaining_zec} ${unit}</b> (≈ ${money(order.remaining_fiat, order.fiat)})` : '',
      order.phase === 'confirming' ? `Подтверждений: ${conf} из ${order.min_conf}` : '',
      order.overpaid_zat ? `Переплата: ${order.overpaid_zec} ${unit}` : '',
      `Memo: <code>${html(order.memo)}</code>`,
      activeInvoice(order) ? `Счёт действует до ${until}` : '',
      !simulated && payable(order) ? 'Перед оплатой проверьте этот счёт в кассе: фото в чате может устареть.' : '',
      !simulated && activeInvoice(order) && !payable(order)
        ? 'QR временно недоступен. Пока не отправляйте платёж; проверьте этот счёт в кассе.' : '',
      order.phase === 'confirming' ? 'Не отправляйте платёж повторно.' : '',
    ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
  }

  bot.callbackQuery(/^cancel:(\d+)$/, roleGuard(['owner', 'barista']), async (ctx) => {
    try {
      if (!activeOrder(ctx.match[1], ctx.from.id)) return ctx.answerCallbackQuery({ text: 'Заказ не найден' });
      cafe.cancelOrder(ctx.match[1]);
      await ctx.answerCallbackQuery({ text: 'Отменён' });
    } catch (e) {
      await ctx.answerCallbackQuery({ text: safeError(e), show_alert: true });
    }
  });

  bot.callbackQuery(/^sim:(\d+)$/, roleGuard(['owner', 'barista']), async (ctx) => {
    const order = activeOrder(ctx.match[1], ctx.from.id);
    if (!order || config.zcash.provider !== 'mock') return ctx.answerCallbackQuery({ text: 'Демо недоступно' });
    try {
      await simulateDemoOrder({ cafe, watcher, id: order.id });
      await ctx.answerCallbackQuery({ text: 'Демо-платёж принят' });
    } catch (error) {
      await ctx.answerCallbackQuery({ text: safeError(error), show_alert: true });
    }
  });

  // Обновляем карточку счёта при смене статуса (оплата пришла в том числе из Mini App).
  const canNotify = order => {
    if (!order?.chat_id) return false;
    const role = cafe.roleOf(order.chat_id);
    return role === 'owner' || (role === 'barista' && order.created_at >= startOfDay());
  };
  const edits = new Map();
  const refresh = async order => {
    if (!canNotify(order) || !order.message_id) return;
    const task = (edits.get(order.id) || Promise.resolve()).then(async () => {
      const current = cafe.getOrder(order.id);
      if (!canNotify(current)) return;
      const caption = invoiceCaption(current);
      const opts = { reply_markup: invoiceKeyboard(current) };
      if (simulated) {
        await bot.api.editMessageText(current.chat_id, current.message_id, caption, { ...opts, parse_mode: 'HTML' });
      } else {
        await bot.api.editMessageMedia(current.chat_id, current.message_id,
          { type: 'photo', media: await invoiceImage(current), caption, parse_mode: 'HTML' }, opts);
      }
    }).catch(() => log.warn('[bot] Не удалось обновить сообщение счёта'));
    edits.set(order.id, task);
    await task;
    if (edits.get(order.id) === task) edits.delete(order.id);
  };
  cafe.on('paid', async (order) => {
    await refresh(order);
    if (canNotify(order)) {
      await bot.api
        .sendMessage(order.chat_id, order.paid_late
          ? `✅ <b>${order.code}</b> оплачен, но уже после истечения счёта. Проверьте, что клиент ещё ждёт заказ.`
          : `✅ <b>${order.code}</b> оплачен — ${order.seen_zec} ${unit}. Можно отдавать заказ!`, {
          parse_mode: 'HTML',
          reply_to_message_id: order.message_id || undefined,
        })
        .catch(() => {});
    }
  });
  cafe.on('expired', refresh);
  cafe.on('cancelled', refresh);

  // Частичная оплата, подтверждения, доплата сверху, деньги на отменённый заказ.
  const notified = new Map(); // order.id → последняя фаза, о которой написали
  cafe.on('payment', async (order) => {
    await refresh(order);
    if (!canNotify(order) || notified.get(order.id) === `${order.phase}:${order.seen_zat}`) return;
    notified.set(order.id, `${order.phase}:${order.seen_zat}`);
    const reply = { parse_mode: 'HTML', reply_to_message_id: order.message_id || undefined };
    if (order.phase === 'underpaid') {
      await bot.api.sendMessage(order.chat_id,
        `⚠️ <b>${order.code}</b>: осталось ${order.remaining_zec} ${unit}. Для доплаты откройте счёт в кассе.`,
        reply).catch(() => {});
    } else if (['cancelled_paid', 'expired_partial'].includes(order.phase) || order.overpaid_zat) {
      const what = order.overpaid_zat ? `переплата ${order.overpaid_zec} ${unit}` : `получено ${order.seen_zec} ${unit}`;
      await bot.api.sendMessage(order.chat_id, `💸 <b>${order.code}</b>: ${what}. Нужен возврат клиенту.`, reply).catch(() => {});
    }
  });

  // Private note text and transaction IDs belong in the authenticated report, not chat history.
  cafe.on('unmatched', async () => {
    for (const id of config.ownerIds) {
      await bot.api.sendMessage(id, 'Поступление без привязки к заказу. Проверьте раздел «Выручка».',
        { reply_markup: appKeyboard() }).catch(() => {});
    }
  });

  // ---------- Списки и отчёты ----------
  bot.command('orders', roleGuard(['owner', 'barista', 'accountant']), async (ctx) => {
    const list = cafe.listOrders({ limit: 10, since: cafe.roleOf(ctx.from.id) === 'barista' ? startOfDay() : undefined });
    if (!list.length) return ctx.reply('Заказов пока нет.');
    const icon = { pending: '⏳', paid: '✅', expired: '⌛', cancelled: '✖️' };
    await ctx.reply(
      list.map((o) => `${icon[o.status]} <code>${o.code}</code> · ${money(o.total_fiat, o.fiat)} · ${o.amount_zec} ${unit}`).join('\n'),
      { parse_mode: 'HTML' },
    );
  });

  bot.command('report', roleGuard(['owner', 'accountant']), async (ctx) => {
    const days = ctx.match ? Number(ctx.match) : 1;
    if (!Number.isInteger(days) || days < 1 || days > 366) return ctx.reply('Укажите период в днях: от 1 до 366.');
    const from = new Date();
    from.setHours(0, 0, 0, 0);
    from.setDate(from.getDate() - (days - 1));
    const rep = cafe.report({ from: from.toISOString() });
    const top = rep.byItem.slice(0, 5).map((i) => `${itemText(i)}: ${i.qty} шт · ${money(i.fiat, fiat)}`);
    await ctx.reply(
      [
        `📊 <b>Выручка за ${days === 1 ? 'сегодня' : `${days} дн.`}</b>`,
        `Заказов: <b>${rep.summary.orders}</b>`,
        `Сумма: <b>${money(rep.summary.fiat, fiat)}</b> = <b>${rep.summary.zec} ${unit}</b>`,
        top.length ? `\nТоп позиций:\n${top.join('\n')}` : '',
      ].join('\n'),
      { parse_mode: 'HTML', reply_markup: appKeyboard() },
    );
  });

  bot.command('key', roleGuard(['owner', 'accountant']), async (ctx) => {
    await ctx.reply('Ключ просмотра остаётся на сервере. Поступления доступны в разделе «Выручка».', {
      reply_markup: appKeyboard(),
    });
  });

  // ---------- Экран гостя и самозаказ ----------
  bot.command('screen', roleGuard(['owner', 'barista']), async (ctx) => {
    const orderUrl = guestUrl();
    if (!orderUrl) return ctx.reply('Для самозаказа нужна публичная HTTPS-ссылка на кассу без DEV_AUTH.');
    const t = screens.displayToken(cafe);
    const displayUrl = `${config.publicUrl}/customer?t=${t}`;
    const png = await QRCode.toBuffer(orderUrl, { margin: 2, width: 720, errorCorrectionLevel: 'M' });
    const kb = new InlineKeyboard();
    kb.url('🖥 Экран у кассы', displayUrl).row().webApp('📱 Самозаказ', orderUrl);
    await ctx.replyWithPhoto(new InputFile(png, 'zecbrew-table.png'), {
      caption: `<b>QR на столик</b>: гость выбирает напиток и получает счёт. ${mode}\n\n`
        + `Экран у кассы (откройте на планшете или втором мониторе):\n<code>${html(displayUrl)}</code>\n\n`
        + 'Ссылку экрана не передавайте гостям. Для гостей предназначен QR.',
      parse_mode: 'HTML',
      protect_content: true,
      reply_markup: kb,
    });
  });

  // ---------- Сотрудники ----------
  bot.command('staff', roleGuard(['owner']), async (ctx) => {
    const [cmd, id, role, ...name] = (ctx.match || '').split(/\s+/).filter(Boolean);
    try {
      if (cmd === 'add' || cmd === 'rm') {
        if (!/^[1-9]\d*$/.test(id || '') || !Number.isSafeInteger(Number(id))) {
          return ctx.reply('Укажите числовой Telegram ID сотрудника.');
        }
        if (Number(id) === ctx.from.id || config.ownerIds.includes(Number(id)) || config.devAuth) {
          return ctx.reply('Свою или закреплённую роль нельзя менять через бота.');
        }
      }
      if (cmd === 'add') {
        const label = name.join(' ');
        if (label.length > 80 || /[\u0000-\u001f\u007f]/u.test(label)) return ctx.reply('Проверьте имя сотрудника.');
        cafe.upsertStaff({ tg_id: Number(id), role, name: label });
        return ctx.reply(`Готово: ${id} → ${ROLE_NAME[role]}`);
      }
      if (cmd === 'rm') {
        if (role) return ctx.reply('Формат: /staff rm ID');
        cafe.removeStaff(Number(id));
        carts.delete(Number(id));
        return ctx.reply(`Удалён: ${id}`);
      }
    } catch (e) {
      return ctx.reply(safeError(e));
    }
    const list = cafe.listStaff().map((s) => `• <code>${s.tg_id}</code> ${html(s.name)} — ${ROLE_NAME[s.role]}`);
    await ctx.reply(
      `<b>Сотрудники</b>\n${list.join('\n') || 'пусто'}\n\nДобавить: <code>/staff add ID barista|accountant|owner Имя</code>\nУдалить: <code>/staff rm ID</code>`,
      { parse_mode: 'HTML' },
    );
  });

  bot.catch(() => log.error('[bot] Не удалось обработать обновление Telegram'));

  bot.api
    .setMyCommands([
      { command: 'start', description: 'Открыть кофейню' },
      { command: 'order', description: 'Заказать кофе' },
      { command: 'new', description: 'Новый заказ' },
      { command: 'orders', description: 'Последние заказы' },
      { command: 'report', description: 'Выручка' },
      { command: 'screen', description: 'Экран гостя и QR самозаказа' },
      { command: 'staff', description: 'Сотрудники (владелец)' },
    ])
    .catch(() => {});
  return { bot, sendInvoice, formatZec };
}
