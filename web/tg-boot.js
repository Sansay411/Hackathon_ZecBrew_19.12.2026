// Only in the Telegram Serverless build: open the screen the bot's button asked for.
// Telegram's launch data stays in the hash.
const query = new URLSearchParams(location.search);
if (query.has('t')) {
  // The hosting serves customer.html at /customer and drops the query when redirecting from .html.
  location.replace('/customer' + location.search + location.hash);
} else if (/^\d+$/.test(query.get('bill') || '')) {
  const launch = location.hash.slice(1);
  history.replaceState(null, '', location.pathname + '#/bill/' + query.get('bill') + (launch ? '?' + launch : ''));
}
