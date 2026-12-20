// Builds tg-app/: the Mini App screens that Telegram Serverless hosts at the bot's own address.
// They are the same files the till serves; only the API address differs. No till logic goes there.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const FILES = [
  'icons.js', 'draft.js', 'fullscreen.js', 'reconciliation.js', 'customer.js',
  'theme.css', 'customer.css', 'customer-studio.css',
  'ui/app.js', 'ui/chrome.js', 'ui/motion.js',
  'ui/tokens.css', 'ui/app.css', 'ui/motion.css', 'ui/studio.css', 'ui/receipt.css',
  'assets/studio', 'assets/fonts', 'assets/golos-text-coffee.woff2',
  'assets/logo.png', 'assets/favicon.png', 'assets/icon-192.png', 'assets/brand-mark.svg',
];

export async function buildMiniApp(apiUrl, out = join(root, 'tg-app')) {
  await rm(out, { recursive: true, force: true });
  for (const file of FILES) {
    await mkdir(dirname(join(out, file)), { recursive: true });
    await cp(join(root, 'web', file), join(out, file), { recursive: true });
  }
  await cp(join(root, 'web', 'tg-boot.js'), join(out, 'tg-boot.js'));
  await writeFile(join(out, 'till.js'), `window.TILL = ${JSON.stringify(apiUrl)};\n`);
  const page = async (source, target, scripts) => {
    const html = await readFile(join(root, 'web', source), 'utf8');
    const tags = scripts.map(src => `  <script src="/${src}"></script>\n`).join('');
    await writeFile(join(out, target), html.replace('</head>', tags + '</head>'));
  };
  await page('app.html', 'index.html', ['till.js', 'tg-boot.js']);
  await page('customer.html', 'customer.html', ['till.js']);
}
