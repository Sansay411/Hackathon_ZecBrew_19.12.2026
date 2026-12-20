// The Mini App on Telegram Serverless calls this till from its own origin. Sign-in travels in
// headers, never in cookies, and only that one configured origin is allowed.
export function miniAppCors(origin) {
  return (req, res, next) => {
    res.vary('Origin');
    if (req.headers.origin !== origin) return next();
    res.set({
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Headers': 'authorization, content-type, idempotency-key, x-display-token, x-order-key',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE',
      'Access-Control-Max-Age': '600',
    });
    return req.method === 'OPTIONS' ? res.sendStatus(204) : next();
  };
}
