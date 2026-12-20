// Every bot button lands here; this sends the Mini App on to the till that is running now.
const query = new URLSearchParams(location.search);
const launch = location.hash.slice(1); // Telegram's launch data, forwarded untouched
const bill = /^\d+$/.test(query.get('bill') || '') ? query.get('bill') : '';
const path = query.has('t')
  ? '/customer?' + new URLSearchParams({ t: query.get('t'), mode: 'order' })
  : '/app';
const hash = bill ? '/bill/' + bill + (launch ? '?' + launch : '') : launch;

if (window.TILL) location.replace(window.TILL + path + (hash ? '#' + hash : ''));
else document.querySelector('p').textContent = 'Касса сейчас выключена. Попробуйте чуть позже.';
