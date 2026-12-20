import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { miniAppCors } from '../src/cors.js';
import { buildMiniApp } from '../scripts/tg-build.mjs';

test('the till answers cross-origin calls from the Mini App address and no other', async t => {
  const app = express();
  app.use('/api', miniAppCors('https://app1.example'), (_req, res) => res.json({ ok: true }));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await new Promise(resolve => server.once('listening', resolve));
  const call = (origin, method = 'GET') => fetch(`http://127.0.0.1:${server.address().port}/api/me`,
    { method, headers: { origin } });
  const preflight = await call('https://app1.example', 'OPTIONS');
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get('access-control-allow-headers'), /authorization/);
  assert.equal((await call('https://app1.example')).headers.get('access-control-allow-origin'), 'https://app1.example');
  assert.equal((await call('https://evil.example')).headers.get('access-control-allow-origin'), null);
});

test('the Serverless build holds the screens and the till address, and no server code or secrets', async t => {
  const out = await mkdtemp(join(tmpdir(), 'zb-tg-'));
  t.after(() => rm(out, { recursive: true, force: true }));
  await buildMiniApp('https://till.example', out);
  const read = file => readFile(join(out, file), 'utf8');
  assert.equal(await read('till.js'), 'window.TILL = "https://till.example";\n');
  assert.match(await read('index.html'), /till\.js"><\/script>\s*<script src="\/tg-boot\.js"/);
  assert.match(await read('customer.html'), /src="\/till\.js"/);
  // Every script and stylesheet the two pages ask for was copied.
  for (const page of ['index.html', 'customer.html']) {
    for (const [, path] of (await read(page)).matchAll(/(?:src|href)="\/([^"]+\.(?:js|css))"/g)) await read(path);
  }
  await read('customer-i18n.js');
  for (const path of ['src/server.js', 'server.js', 'env.telegram']) await assert.rejects(read(path));
});
