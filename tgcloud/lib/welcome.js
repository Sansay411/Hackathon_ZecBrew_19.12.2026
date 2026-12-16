// The bot never asks for funds, a wallet, personal information or keys.
export const START_CLIP = 'assets/zecbrew-start-v12.mp4';
const intro = '<b>Кофейня ZecBrew</b>\n\n' +
  'Выбери кофе и выставь счёт. Попробуй внести половину: касса покажет, ' +
  'сколько осталось, и соберёт обе части оплаты в один чек.\n\n' +
  'Деньги не списываются.';
const help = '<b>Как работает кофейня ZecBrew</b>\n\n' +
  'Выбери кофе в меню, выставь счёт и нажми «Внести половину». ' +
  'Затем внеси остаток и найди готовый чек в «Заказах».\n\n' +
  'Деньги не списываются. Чеки хранятся сутки.';

export async function welcome(api, message) {
  if (message?.chat?.type !== 'private' || message.from?.is_bot) return;
  const command = /^\/(start|help)(?:@\w+)?(?:\s|$)/i.exec(message.text || '')?.[1].toLowerCase();
  if (!command || !Number.isSafeInteger(message.chat.id) || message.chat.id <= 0) return;

  let configuredUrl = '';
  try {
    configuredUrl = (await api.getChatMenuButton())?.web_app?.url || '';
  } catch {
    // An unavailable menu-button lookup should not prevent /start.
  }
  const url = /^https:\/\/app\d+\.tgcloud\.ai\/?$/.test(configuredUrl)
    ? configuredUrl.replace(/\/?$/, '/')
    : `https://app${(await api.getMe()).id}.tgcloud.ai/`;
  const base = {
    chat_id: message.chat.id,
    parse_mode: 'HTML',
    reply_markup: { inline_keyboard: [[{ text: 'Открыть кофейню', web_app: { url } }]] },
  };
  if (command === 'start') {
    try {
      // The Bot API downloads the public, silent H.264 clip from our Mini App.
      // Keep the animation, caption and launch button on the same message.
      await api.sendAnimation({ ...base, animation: url + START_CLIP, caption: intro });
      return;
    } catch (error) {
      // Resending as text won't bypass chat restrictions or rate limits.
      if (error?.code === 403 || error?.code === 429) throw error;
    }
  }
  await api.sendMessage({ ...base, text: command === 'help' ? help : intro });
}
