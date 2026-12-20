import test from 'node:test';
import assert from 'node:assert/strict';
import { configureFullscreen } from '../web/fullscreen.js';

function setup(platform = 'android') {
  const values = new Map(), classes = new Set(), listeners = new Map();
  const root = {
    classList: { toggle(k, b) { b ? classes.add(k) : classes.delete(k); } },
    style: { getPropertyValue: (k) => values.get(k), setProperty: (k, v) => values.set(k, v) },
  };
  let requests = 0, exits = 0;
  const tg = {
    platform,
    isVersionAtLeast: (v) => v === '8.0',
    isFullscreen: false,
    safeAreaInset: { top: 54, bottom: 32, left: 0, right: 0 },
    contentSafeAreaInset: { top: 44, bottom: 0, left: 0, right: 0 },
    onEvent: (k, fn) => listeners.set(k, fn),
    requestFullscreen: () => { ++requests; },
    exitFullscreen: () => { ++exits; },
  };
  return { tg, root, classes, values, dispatch: (k) => listeners.get(k)?.(),
    requests: () => requests, exits: () => exits, listenerCount: () => listeners.size };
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
  assert.equal(f.values.get('--zb-inset-top'), '100px');
  f.tg.isFullscreen = false;
  f.tg.safeAreaInset = { top: 47 };
  f.tg.contentSafeAreaInset = { top: 52 };
  f.dispatch('contentSafeAreaChanged');
  assert.equal(f.values.get('--zb-inset-top'), '99px');
  assert.ok(f.classes.has('tg-overlay-insets'));
  assert.ok(!f.classes.has('tg-immersive'));
  assert.equal(f.requests(), 1);
});

test('desktop and unknown platforms never request fullscreen, and desktop exits if launched full', () => {
  for (const platform of ['tdesktop', 'macos', 'web', 'weba', 'webk', 'unigram', 'unknown', '']) {
    const f = setup(platform);
    configureFullscreen(f.tg, f.root);
    assert.equal(f.requests(), 0, `${platform || 'empty'} must not request fullscreen`);
    assert.equal(f.exits(), 0);
  }
  const deskFull = setup('tdesktop');
  deskFull.tg.isFullscreen = true;
  configureFullscreen(deskFull.tg, deskFull.root);
  assert.equal(deskFull.requests(), 0);
  assert.equal(deskFull.exits(), 1);
  // A later manual toggle into fullscreen must not be reverted by fit().
  deskFull.dispatch('fullscreenChanged');
  assert.equal(deskFull.exits(), 1);
  const brokenExit = setup('macos');
  brokenExit.tg.isFullscreen = true;
  brokenExit.tg.exitFullscreen = () => { throw Error('Unsupported'); };
  assert.doesNotThrow(() => configureFullscreen(brokenExit.tg, brokenExit.root));
});