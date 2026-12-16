// Минимальный клиент lightwalletd (gRPC поверх HTTP/2, без зависимостей).
// Сервис cash.z.wallet.sdk.rpc.CompactTxStreamer, нужные нам методы:
//   GetLightdInfo  — сеть, высота, версия сервера (проверка подключения);
//   GetLatestBlock — высота вершины цепочки (считаем подтверждения);
//   GetTransaction — сырая транзакция и её высота по txid (сверка платежа с цепочкой).
// Расшифровка платежей ключом просмотра делается кошельком (см. devtool.js), а не здесь.
import http2 from 'node:http2';

const SERVICE = '/cash.z.wallet.sdk.rpc.CompactTxStreamer';

// ---------- protobuf: ровно столько, сколько нужно ----------
function readVarint(buf, pos) {
  let result = 0n;
  let shift = 0n;
  for (;;) {
    if (pos >= buf.length) throw new Error('protobuf: обрезанный varint');
    const b = buf[pos++];
    result |= BigInt(b & 0x7f) << shift;
    if (!(b & 0x80)) return [result, pos];
    shift += 7n;
  }
}

/** Разбирает сообщение в { номер_поля: [значения] }; varint → BigInt, bytes → Buffer. */
export function decodeFields(buf) {
  const out = {};
  let pos = 0;
  while (pos < buf.length) {
    let key;
    [key, pos] = readVarint(buf, pos);
    const field = Number(key >> 3n);
    const wire = Number(key & 7n);
    let val;
    if (wire === 0) [val, pos] = readVarint(buf, pos);
    else if (wire === 2) {
      let len;
      [len, pos] = readVarint(buf, pos);
      val = buf.subarray(pos, pos + Number(len));
      pos += Number(len);
    } else if (wire === 1) { val = buf.subarray(pos, pos + 8); pos += 8; }
    else if (wire === 5) { val = buf.subarray(pos, pos + 4); pos += 4; }
    else throw new Error(`protobuf: тип ${wire} не поддержан`);
    (out[field] ||= []).push(val);
  }
  return out;
}

function varint(n) {
  let v = BigInt(n);
  const bytes = [];
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v) b |= 0x80;
    bytes.push(b);
  } while (v);
  return Buffer.from(bytes);
}

const bytesField = (field, buf) => Buffer.concat([varint((field << 3) | 2), varint(buf.length), buf]);

const str = (f) => (f ? f[0].toString('utf8') : '');
const num = (f) => (f ? Number(f[0]) : 0);

/** txid в RPC и обозревателях пишется в обратном порядке байт. */
export const txidToBytes = (hex) => Buffer.from(hex, 'hex').reverse();

// ---------- gRPC ----------
function frame(msg) {
  const head = Buffer.alloc(5);
  head.writeUInt32BE(msg.length, 1);
  return Buffer.concat([head, msg]);
}

function unframe(buf) {
  const msgs = [];
  let pos = 0;
  while (pos + 5 <= buf.length) {
    const len = buf.readUInt32BE(pos + 1);
    msgs.push(buf.subarray(pos + 5, pos + 5 + len));
    pos += 5 + len;
  }
  return msgs;
}

export class LightwalletdClient {
  /** @param {string} server  host:port, например testnet.zec.rocks:443 */
  constructor(server, { tls = true, timeoutMs = 15_000 } = {}) {
    this.origin = `${tls ? 'https' : 'http'}://${server}`;
    this.timeoutMs = timeoutMs;
    this.session = null;
  }

  connect() {
    if (this.session && !this.session.closed && !this.session.destroyed) return this.session;
    this.session = http2.connect(this.origin);
    this.session.on('error', () => {}); // ошибка придёт в конкретный вызов
    this.session.unref?.();
    return this.session;
  }

  close() {
    this.session?.close();
    this.session = null;
  }

  unary(method, body = Buffer.alloc(0)) {
    return new Promise((resolve, reject) => {
      let session;
      try {
        session = this.connect();
      } catch (e) {
        return reject(e);
      }
      const req = session.request({
        ':method': 'POST',
        ':path': `${SERVICE}/${method}`,
        'content-type': 'application/grpc',
        te: 'trailers',
      });
      const chunks = [];
      let status = null;
      let message = '';
      const timer = setTimeout(() => {
        req.close(http2.constants.NGHTTP2_CANCEL);
        reject(new Error(`lightwalletd ${method}: таймаут`));
      }, this.timeoutMs);
      const grab = (h) => {
        if (h['grpc-status'] !== undefined) status = Number(h['grpc-status']);
        if (h['grpc-message']) message = decodeURIComponent(h['grpc-message']);
      };
      req.on('response', grab);
      req.on('trailers', grab);
      req.on('data', (c) => chunks.push(c));
      req.on('error', (e) => { clearTimeout(timer); reject(new Error(`lightwalletd ${method}: ${e.message}`)); });
      req.on('end', () => {
        clearTimeout(timer);
        if (status !== 0 && status !== null) return reject(new Error(`lightwalletd ${method}: ${message || `gRPC ${status}`}`));
        const [msg] = unframe(Buffer.concat(chunks));
        resolve(decodeFields(msg ?? Buffer.alloc(0)));
      });
      req.end(frame(body));
    });
  }

  async getLightdInfo() {
    const f = await this.unary('GetLightdInfo');
    return {
      version: str(f[1]),
      vendor: str(f[2]),
      chainName: str(f[4]),
      saplingActivationHeight: num(f[5]),
      blockHeight: num(f[7]),
      estimatedHeight: num(f[12]),
    };
  }

  async getLatestBlock() {
    const f = await this.unary('GetLatestBlock');
    return { height: num(f[1]), hash: f[2] ? Buffer.from(f[2]).reverse().toString('hex') : '' };
  }

  /** Возвращает { height, size } или null, если сервер такой транзакции не знает. height 0 — в мемпуле. */
  async getTransaction(txid) {
    try {
      const f = await this.unary('GetTransaction', bytesField(3, txidToBytes(txid)));
      return { height: num(f[2]), size: f[1] ? f[1][0].length : 0 };
    } catch (e) {
      if (/not found|NotFound|No information/i.test(e.message)) return null;
      throw e;
    }
  }
}
