// Build the standalone Telegram demo. Do not upload web/ wholesale: it also
// contains the Express customer UI, design sources and non-Telegram entry points.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { START_CLIP } from '../tgcloud/lib/welcome.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = 'node_modules/.cache/zecbrew-tg';
const config = JSON.parse(await readFile(join(root, 'tgcloud.jsonc'), 'utf8'));
if (config.static.source !== source) throw new Error('Unexpected tgcloud output location');
const dst = resolve(root, source);
const web = join(root, 'web');
const outputs = new Map();
const html = (await readFile(join(web, 'index.html'), 'utf8'))
  .replace(/\s*<script type="importmap">[\s\S]*?<\/script>/, '')
  .replace(/\s*<script type="module" src="\/scene3d\.js"><\/script>/, '')
  .replace('<title>ZecBrew — касса</title>', '<title>ZecBrew · Кофейня</title>\n  <meta name="description" content="Меню ZecBrew: кофе и десерты. Открой кофейню в Telegram." />');


const built = await build({
  absWorkingDir: root, entryPoints: ['web/app.js'], outdir: dst,
  bundle: true, platform: 'browser', format: 'esm', minify: true, target: 'es2022',
  charset: 'utf8', write: false, metafile: true, legalComments: 'inline',
  plugins: [{
    name: 'zecbrew-web-roots',
    setup(context) {
      context.onResolve({ filter: /^\/(?:icons|winter|cloud|fullscreen|site|draft)\.js$/ },
        ({ path }) => ({ path: join(web, path.slice(1)) }));
      context.onResolve({ filter: /^\/vendor\/three\/jsm\// }, ({ path }) => ({
        path: join(root, 'node_modules/three/examples/jsm', path.slice('/vendor/three/jsm/'.length)),
      }));
    },
  }],
});
if (!built.metafile.inputs['web/cloud.js']) throw new Error('Mini App requires the Telegram Serverless bridge.');
for (const file of built.outputFiles) {
  const name = file.path.slice(dst.length + 1);
  if (name !== 'app.js') throw new Error('Unexpected JS bundle');
  outputs.set(name, file.contents);
}
// Keep a harmless version for already-open older clients that cached HTML.
outputs.set('scene3d.js', 'export {};\n');
for (const file of ['manifest.webmanifest', 'theme.css', 'styles.css', 'site.css']) {
  outputs.set(file, await readFile(join(web, file)));
}
// Assemble the independent Cloud UI layers into the cache-busted CSS.
const uiLayers = ['tg-menu-v11.css', 'tg-product-v11.css', 'tg-order-v11.css'];
outputs.set('styles.css', Buffer.concat([
  outputs.get('styles.css'),
  ...await Promise.all(uiLayers.map(async file =>
    Buffer.concat([Buffer.from('\n'), await readFile(join(web, file))]))),
]));
const rev = (name) => createHash('sha256').update(outputs.get(name)).digest('hex').slice(0, 12);
const release = ['app.js', 'styles.css', 'theme.css'].reduce(
  (page, name) => page.replace(`"/${name}"`, `"/${name}?v=${rev(name)}"`),
  html.replace('content="#161514"', 'content="#f5f5f7"').replace('</head>',
    '  <link rel="preload" href="/assets/golos-text-coffee.woff2" as="font" type="font/woff2" crossorigin />\n' +
    '  <link rel="stylesheet" data-zb-site href="/site.css?v=' + rev('site.css') + '" />\n</head>'),
);
outputs.set('index.html', release);

// Explicit public asset directories only; ignore prompts, unpublished avatar
// drafts and symlinks. No .env files, databases, user exports or source maps.
for (const [dir, pattern] of [
  ['assets', /^(?:(?:favicon|icon-192|icon-512|logo)\.png|brand(?:-mark)?\.svg|zecbrew-start\.mp4|zecbrew-coffee-start\.mp4|zecbrew-start-coffee-v2\.mp4|zecbrew-start-amber\.mp4|zecbrew-start-v11\.mp4|zecpay\.(?:webp|mp4)|zecbrew-winter\.webp|zecbrew-coffee\.webp|golos-text-coffee\.woff2|golos-text-ofl\.txt)$/],
  ['assets/3d', /^[a-z0-9_-]+\.webp$/],
  ['assets/fx', /^[a-z0-9_-]+\.webp$/],
]) {
  const folder = join(web, dir);
  if (!(await lstat(folder)).isDirectory()) throw new Error('Unexpected asset directory');
  for (const file of await readdir(folder, { withFileTypes: true })) {
    const asset = dir + '/' + file.name;
    if (file.isFile() && (pattern.test(file.name) || asset === START_CLIP)) {
      outputs.set(asset, await readFile(join(folder, file.name)));
    }
  }
}
const welcomeClip = outputs.get(START_CLIP);
if (!welcomeClip || welcomeClip.length < 32 || welcomeClip.length > 4 * 1024 * 1024 ||
    welcomeClip.toString('ascii', 4, 8) !== 'ftyp') {
  throw new Error('Missing or invalid Telegram animation: web/' + START_CLIP + ' (MP4 ≤4 MiB)');
}
const coffeeHero = outputs.get('assets/zecbrew-coffee.webp');
if (!coffeeHero || coffeeHero.length < 20 || coffeeHero.toString('ascii', 0, 4) !== 'RIFF' ||
    coffeeHero.toString('ascii', 8, 12) !== 'WEBP' || coffeeHero.readUInt32LE(4) + 8 !== coffeeHero.length) {
  throw new Error('Missing or invalid Telegram hero: web/assets/zecbrew-coffee.webp');
}

const depositMotion = outputs.get('assets/zecpay.mp4');
const depositPoster = outputs.get('assets/zecpay.webp');
if (!depositMotion || depositMotion.length < 24 || depositMotion.length > 420 * 1024 ||
    depositMotion.toString('ascii', 4, 8) !== 'ftyp') {
  throw new Error('ZEC motion must be a short MP4 under 420 KB');
}
if (!depositPoster || depositPoster.length < 20 || depositPoster.length > 120 * 1024 ||
    depositPoster.toString('ascii', 0, 4) !== 'RIFF' ||
    depositPoster.toString('ascii', 8, 12) !== 'WEBP' ||
    depositPoster.readUInt32LE(4) + 8 !== depositPoster.length) {
  throw new Error('ZEC motion requires a valid WebP poster under 120 KB');
}

// The display pack must be complete: no broken product or checkout imagery.
const studioModels = ['espresso', 'americano', 'cappuccino', 'latte', 'flatwhite', 'raf',
  'matcha', 'cocoa', 'croissant', 'cheesecake', 'zec_coin', 'shield', 'vault'];
for (const model of studioModels) {
  const bytes = outputs.get('assets/3d/' + model + '.webp');
  if (!bytes || bytes.length < 20 || bytes.length > 256 * 1024 ||
      bytes.toString('ascii', 0, 4) !== 'RIFF' ||
      bytes.toString('ascii', 8, 12) !== 'WEBP' || bytes.readUInt32LE(4) + 8 !== bytes.length) {
    throw new Error('Missing, oversized or invalid studio model render: ' + model);
  }
}

// tgcloud uploads everything under its source (including symlinks). Refuse
// unfamiliar files instead of accidentally publishing or deleting them.
async function checkOutput(folder, prefix = '') {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const key = prefix + entry.name;
    if (entry.isDirectory() && ['assets', 'assets/3d', 'assets/fx'].includes(key)) {
      await checkOutput(join(folder, entry.name), key + '/');
    } else if (!entry.isFile() || !outputs.has(key) || (await lstat(join(folder, entry.name))).nlink !== 1) {
      throw new Error('Unexpected file in the Telegram build cache: ' + key);
    }
  }
}
let dir = root;
for (const part of source.split('/')) {
  dir = join(dir, part);
  await mkdir(dir, { recursive: true });
  if (!(await lstat(dir)).isDirectory()) throw new Error('Unexpected Telegram build directory');
}
await checkOutput(dst);
let bytes = 0;
for (const [file, value] of outputs) {
  const dest = join(dst, file);
  await mkdir(dirname(dest), { recursive: true });
  await writeFile(dest, value);
  bytes += Buffer.byteLength(value);
}
console.log('Telegram demo:', outputs.size, 'files,', (bytes / 1048576).toFixed(2), 'MiB →', source);
