import { test } from 'node:test';
import assert from 'node:assert/strict';
import http2 from 'node:http2';
import { once } from 'node:events';
import { decodeFields, LightwalletdClient, txidToBytes } from '../src/zcash/lightwalletd.js';

test('protobuf: rejects truncated, excessive and invalid fields', () => {
  for (const data of [[8, 128], [0, 0], [10, 4, 9], [9, 0], [13], [8, ...Array(11).fill(255)]]) {
    assert.throws(() => decodeFields(Buffer.from(data)), /protobuf/);
  }
});

test('GetTransaction: strict explorer txid, wire order and fork/mempool sentinels', async () => {
  const c = new LightwalletdClient('localhost:1');
  const hash = Buffer.from(Array.from({ length: 32 }, (_, i) => i));
  assert.throws(() => txidToBytes('not-a-tx'), /txid/);
  const height = [0n];
  c.unary = async (method, body) => {
    assert.equal(method, 'GetTransaction');
    assert.deepEqual(body, Buffer.concat([Buffer.from([26, 32]), Buffer.from(hash).reverse()]));
    return { 1: [Buffer.of(1)], 2: height };
  };
  const lookup = () => c.getTransaction(hash.toString('hex'));
  assert.equal((await lookup()).height, 0);
  height[0] = 0xffffffffffffffffn;
  assert.equal(await lookup(), null);
  height[0] = 0x100000000n;
  await assert.rejects(lookup(), /высота/);
});

test('gRPC: a partial response, omitted status or malformed payload cannot become a chain tip', async (t) => {
  const s = http2.createServer();
  const replies = [
    ['0', [0, 0, 0, 0, 2, 8]],
    [null, [0, 0, 0, 0, 2, 8, 100]],
    ['0', [0, 0, 0, 0, 1, 8]],
    ['0', [0, 0, 0, 0, 2, 8, 101]],
  ];
  s.on('stream', (stream) => {
    const [status, payload] = replies.shift();
    stream.respond({ 'content-type': 'application/grpc', ...(status && { 'grpc-status': status }) });
    stream.end(Buffer.from(payload));
  });
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  const c = new LightwalletdClient('127.0.0.1:' + s.address().port, { tls: false });
  t.after(() => { c.close(); s.close(); });
  await assert.rejects(c.getLatestBlock(), /gRPC/);
  await assert.rejects(c.getLatestBlock(), /gRPC/);
  await assert.rejects(c.getLatestBlock(), /protobuf/);
  assert.equal((await c.getLatestBlock()).height, 101);
});
