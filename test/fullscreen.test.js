import test from 'node:test';
import assert from 'node:assert/strict';
import { configureFullscreen } from '../web/fullscreen.js';

function setup() {
  const values = new Map(), classes = new Set(), listeners = new Map();
  const root = {
    classList: { toggle(k, b) { b ? classes.add(k) : classes.delete(k); } },
    style: { getPropertyValue: (k) => values.get(k), setProperty: (k, v) => values.set(k, v) },
  };
  let requests = 0;
  const tg = {
    isVersionAtLeast: (v) => v === '8.0',
    isFullscreen: false,
    safeAreaInset: { top: 54, bottom: 32, left: 0, right: 0 },
    contentSafeAreaInset: { top: 44, bottom: 0, left: 0, right: 0 },
    onEvent: (k, fn) => listeners.set(k, fn),
    requestFullscreen: () => { ++requests; },
  };
  return { tg, root, classes, values, dispatch: (k) => listeners.get(k)?.(),
    requests: () => requests, listenerCount: () => listeners.size };
}

test('fullscreen requests exactly once and reserves device and Telegram UI insets', () => {
  const f = setup();
  configureFullscreen(f.tg, f.root);
  assert.equal(f.requests(), 1);
  assert.equal(f.values.get('--zb-inset-top'), '98px');
  f.tg.isFullscreen = true;
  f.dispatch('fullscreenChanged');
  assert.ok(f.classes.has('tg-immersive'));
  assert.equal(f.values.get('--zb-inset-top'), '98px');
  assert.equal(f.values.get('--zb-inset-bottom'), '32px');
  f.tg.safeAreaInset = { left: 58, right: 44, top: 0, bottom: 12 };
  f.dispatch('safeAreaChanged');
  assert.equal(f.values.get('--zb-inset-left'), '58px');
  f.tg.isFullscreen = false;
  f.dispatch('fullscreenChanged');
  assert.equal(f.values.get('--zb-inset-left'), '0px');
  assert.ok(!f.classes.has('tg-immersive'));
  assert.equal(f.requests(), 1);
});

test('fullscreen is nonblocking on old or unsupported SDKs and does not request when already full', () => {
  const old = setup();
  old.tg.isVersionAtLeast = () => false;
  configureFullscreen(old.tg, old.root);
  assert.equal(old.requests(), 0);
  assert.equal(old.listenerCount(), 0);
  const unsupported = setup();
  unsupported.tg.requestFullscreen = () => { throw Error('Unsupported'); };
  assert.doesNotThrow(() => configureFullscreen(unsupported.tg, unsupported.root));
  assert.ok(!unsupported.classes.has('tg-immersive'));
  const ready = setup();
  ready.tg.isFullscreen = true;
  configureFullscreen(ready.tg, ready.root);
  assert.equal(ready.requests(), 0);
  assert.ok(ready.classes.has('tg-immersive'));
});

test('expanded iOS reserves late-arriving controls and fullscreen gets a cold-start floor', () => {
  const f = setup();
  f.tg.platform = 'ios';
  f.tg.safeAreaInset = {};
  f.tg.contentSafeAreaInset = {};
  configureFullscreen(f.tg, f.root);
  assert.equal(f.values.get('--zb-inset-top'), '0px');
  f.tg.isFullscreen = true;
  f.dispatch('fullscreenChanged');
  assert.equal(f.values.get('--zb-inset-top'), '64px');
  f.tg.isFullscreen = false;
  f.tg.safeAreaInset = { top: 47 };
  f.tg.contentSafeAreaInset = { top: 52 };
  f.dispatch('contentSafeAreaChanged');
  assert.equal(f.values.get('--zb-inset-top'), '99px');
  assert.ok(f.classes.has('tg-overlay-insets'));
  assert.ok(!f.classes.has('tg-immersive'));
  assert.equal(f.requests(), 1);
});