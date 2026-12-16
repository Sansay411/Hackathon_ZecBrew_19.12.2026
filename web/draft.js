// A cart draft is device-local and only contains menu IDs and quantities.
// Read it after Telegram authentication and resolve all prices from the current menu.
const retentionMs = 6 * 60 * 60 * 1000;
const maxItems = 100;
const rootKey = 'zecbrew.cart.v1.';
const asId = (id) => typeof id === 'number' && Number.isSafeInteger(id) && id > 0;
const keyFor = (id) => asId(id) ? rootKey + id : null;
const validQuantity = (n) => Number.isInteger(n) && n > 0 && n <= 99;
const pickStorage = (storage) => storage ?? globalThis.localStorage;

export function readCartDraft(userId, menu, storage, now = Date.now()) {
  const key = keyFor(userId);
  const items = new Map();
  if (!key || !Array.isArray(menu)) return items;
  try {
    const device = pickStorage(storage);
    if (!device) return items;
    const raw = device.getItem(key);
    if (!raw) return items;
    if (raw.length > 7000) { device.removeItem(key); return items; }
    const value = JSON.parse(raw);
    if (!value || !Number.isSafeInteger(value.savedAt) || value.savedAt > now ||
        now - value.savedAt >= retentionMs || !Array.isArray(value.lines) || value.lines.length > maxItems) {
      device.removeItem(key);
      return items;
    }
    const active = new Set(menu.filter(m => m && m.active !== 0 && m.active !== false).map(m => m.id));
    for (const pair of value.lines) {
      if (!Array.isArray(pair) || pair.length !== 2) continue;
      const [id, quantity] = pair;
      if (asId(id) && active.has(id) && validQuantity(quantity)) items.set(id, quantity);
    }
    return items;
  } catch {
    // WebViews can restrict persistent storage; a new cart still works.
    return items;
  }
}

export function writeCartDraft(userId, items, storage, now = Date.now()) {
  const key = keyFor(userId);
  if (!key || !(items instanceof Map)) return;
  try {
    const device = pickStorage(storage);
    if (!device) return;
    const lines = [...items].filter(([id, n]) => asId(id) && validQuantity(n)).slice(0, maxItems);
    if (lines.length) device.setItem(key, JSON.stringify({ savedAt: now, lines }));
    else device.removeItem(key);
  } catch {
    // A storage error is never a checkout error.
  }
}
