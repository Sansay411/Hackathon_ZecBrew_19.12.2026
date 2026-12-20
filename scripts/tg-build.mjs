// Builds tg-app/: the Mini App screens that Telegram Serverless hosts at the bot's own address.
// They are the same files the till serves; only the API address differs. No till logic goes there.
import { cp, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { parseArgs } from 'node:util';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const FILES = [
  'manifest.webmanifest', 'icons.js', 'draft.js', 'fullscreen.js', 'reconciliation.js', 'customer.js', 'customer-i18n.js',
  'theme.css', 'customer.css', 'customer-studio.css',
  'ui/app.js', 'ui/team.js', 'ui/chrome.js', 'ui/motion.js',
  'ui/tokens.css', 'ui/app.css', 'ui/motion.css', 'ui/studio.css', 'ui/receipt.css',
  'assets/studio', 'assets/fonts', 'assets/golos-text-coffee.woff2',
  'assets/logo.png', 'assets/favicon.png', 'assets/icon-192.png', 'assets/icon-512.png', 'assets/brand-mark.svg',
];

export async function buildMiniApp(apiUrl, out) {
  const origin = new URL(apiUrl);
  if (origin.protocol !== 'https:' || origin.username || origin.password || origin.search || origin.hash || origin.pathname !== '/') {
    throw new Error('Use the public HTTPS origin without credentials, a path, query or fragment.');
  }
  apiUrl = origin.origin;
  out ??= await mkdtemp(join(tmpdir(), 'zb-miniapp-'));
  await mkdir(out, { recursive: true });
  if ((await readdir(out)).length) throw new Error('Choose a new or empty output folder; existing files will not be deleted.');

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
  return out;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { 'api-url': { type: 'string' }, out: { type: 'string' } } });
  if (!values['api-url']) throw new Error('Missing --api-url https://your-till.example');
  console.log('Offline Mini App bundle:', await buildMiniApp(values['api-url'], values.out));
}
