import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readCartDraft, writeCartDraft } from '../web/draft.js';

function device() {
  const values = new Map();
  return { values, getItem: k => values.get(k), setItem: (k,v) => values.set(k,v), removeItem: k => values.delete(k) };
}
const items = new Map([[1, 2], [4, 1], [6, 8]]);
const menu = [{id:1,active:1,price_fiat:999},{id:4,active:0},{id:6,active:false},{id:7,active:1}];
test('cart draft keeps quantities but hides inactive items and works by verified account', () => {
  const d = device();
  writeCartDraft(712,items,d,500);
  assert.deepEqual([...readCartDraft(712,menu,d,510)], [[1,2]]);
  assert.equal(readCartDraft(713,menu,d,510).size,0);
  assert.equal(readCartDraft('712',menu,d,510).size,0);
  assert.doesNotMatch([...d.values.values()][0], /999|price|total/);
  writeCartDraft(712,new Map(),d,530);
  assert.equal(d.values.size,0);
});
test('cart draft expires and does not restore malformed or overlarge quantities', () => {
  const d = device();
  writeCartDraft(712,items,d,500);
  assert.equal(readCartDraft(712,menu,d,500 + 6*60*60*1000).size,0);
  d.setItem('zecbrew.cart.v1.712', JSON.stringify({savedAt:560,lines:[[1,500],[7,-2],[7,2],null]}));
  assert.deepEqual([...readCartDraft(712,menu,d,580)],[[7,2]]);
  d.setItem('zecbrew.cart.v1.712','{');
  assert.equal(readCartDraft(712,menu,d,600).size,0);
});
test('blocked storage neither throws nor blocks an order', () => {
  const denied = new Proxy({}, {get(){throw Error('Storage disabled');}});
  assert.doesNotThrow(() => writeCartDraft(712,items,denied));
  assert.equal(readCartDraft(712,menu,denied).size,0);
});
