// Only loaded by the Mini App under its tgcloud.ai origin. No /api fallback:
// Express dev headers or raw initData have no place in this transport.
const errorWith = (code, message, canRetry = false) => Object.assign(new Error(message), { code, canRetry });
const loginError = () => errorWith('AUTH', 'Открой кофейню заново из чата с ZecBrew.');
const startupReads = new Set(['/me', '/menu']);
const endpointMessages = {
  BAD_INPUT: 'Проверь состав заказа или способ оплаты и попробуй ещё раз.',
  UNAVAILABLE: 'Эта функция недоступна в кофейне.',
  NOT_FOUND: 'Счёт не найден. Проверь историю заказов.',
  CLOSED: 'Счёт уже закрыт или подтверждается. Проверь «Заказы».',
  LIMIT: 'У тебя 24 открытых счёта. Закрой один из них.',
  AMBIGUOUS: 'На эту сумму открыты два счёта. Выбери оплату с кодом заказа.',
  BUSY: 'Заказ обновился в другом окне. Проверь «Заказы».',
};

function connectionError(input, canRetry = false) {
  if (input.method === 'POST') {
    const action = input.path === '/orders' ? 'создание счёта'
      : input.path.endsWith('/cancel') ? 'отмену счёта' : 'оплату';
    return errorWith('RESULT_UNKNOWN', `Нет ответа на ${action}. Проверь «Заказы» перед повтором.`);
  }
  const what = input.path === '/menu' ? 'загрузить меню'
    : input.path.startsWith('/orders') ? 'обновить заказы' : 'открыть кофейню';
  return errorWith('CONNECTION', `Не удалось ${what}. Проверь интернет и попробуй снова.`, canRetry);
}

function call(tg, input) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(connectionError(input)), 12000);
    try {
      tg.Serverless.call('demo', input, (error, result) => {
        clearTimeout(timeout);
        if (!error) return resolve(result);
        if (error.type === 'UNAUTHORIZED' || error.status === 401 || error.status === 403) {
          return reject(loginError());
        }
        if (error.type === 'ENDPOINT_ERROR') {
          const code = error.parameters?.code;
          if (code === 'AUTH') return reject(loginError());
          const message = Object.hasOwn(endpointMessages, code) ? endpointMessages[code] : 'Не получилось выполнить это действие.';
          return reject(errorWith('REFUSED', message));
        }
        if (error.status === 429) {
          return reject(errorWith('RATE_LIMITED', 'Слишком много запросов. Подожди немного и попробуй снова.'));
        }
        reject(connectionError(input, [0, 502, 503, 504].includes(error.status)));
      });
    } catch {
      clearTimeout(timeout);
      reject(errorWith('CLIENT', 'Не удалось запустить кофейню. Обнови Telegram и открой бота снова.'));
    }
  });
}

export async function cloudApi(tg, path, { method = 'GET', body } = {}) {
  if (!tg?.initData) throw errorWith('AUTH', 'Запусти /start в Telegram и нажми «Открыть кофейню».');
  if (typeof tg.Serverless?.call !== 'function') throw errorWith('CLIENT', 'Обнови Telegram и открой кофейню заново.');
  const input = { path, method };
  if (method === 'POST') {
    input.requestId = Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('');
    input.body = body ?? {};
  }
  try {
    return await call(tg, input);
  } catch (error) {
    // One immediate retry only for reads used at launch after a transient
    // transport failure. The UI already polls orders. Never replay a write.
    if (method === 'GET' && startupReads.has(path) && error.canRetry) return call(tg, input);
    throw error;
  }
}
