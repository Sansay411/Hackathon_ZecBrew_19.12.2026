// 3D-иконки позиций меню (сгенерированы Codex, лежат в /assets/3d). Если картинки нет — остаётся эмодзи.
const BY_NAME = [
  [/эспрессо|американо|флэт|флет/i, 'espresso'],
  [/капуч/i, 'cappuccino'],
  [/матча/i, 'matcha'],
  [/латте/i, 'latte'],
  [/раф/i, 'raf'],
  [/какао|шокол/i, 'cocoa'],
  [/круассан|выпеч|булоч/i, 'croissant'],
  [/чизкейк|торт|десерт|пирож/i, 'cheesecake'],
];

export function iconName(item) {
  const name = String(item?.name || '');
  for (const [re, file] of BY_NAME) if (re.test(name)) return file;
  if (item?.category === 'Кофе') return 'espresso';
  return null;
}

/** <img> с 3D-иконкой и запасным эмодзи. esc — функция экранирования из вызывающего модуля. */
export function iconHtml(item, esc, cls = 'i3d') {
  const f = iconName(item);
  const emoji = esc(item?.emoji || '☕');
  if (!f) return `<span class="${cls} emoji">${emoji}</span>`;
  return `<img class="${cls}" src="/assets/3d/${f}.webp" alt="" loading="lazy" decoding="async" data-e="${emoji}"
    onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:this.className+' emoji',textContent:this.dataset.e}))" />`;
}

export const ui3d = (name, cls = 'i3d') => `<img class="${cls}" src="/assets/3d/${name}.webp" alt="" decoding="async" onerror="this.remove()" />`;
