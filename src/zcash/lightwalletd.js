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
    if (shift === 63n && b > 1) throw new Error('protobuf: varint за пределами uint64');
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
    if (!field || field > 0x1fffffff) throw new Error('protobuf: неверный номер поля');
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
    if (pos > buf.length) throw new Error('protobuf: обрезанное поле');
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
const num = (f) => {
  if (!f) return 0;
  if (f.length !== 1 || typeof f[0] !== 'bigint' || f[0] > 0xffffffffn) throw new Error('lightwalletd: неверная высота');
  return Number(f[0]);
};

/** txid в RPC и обозревателях пишется в обратном порядке байт. */
export function txidToBytes(hex) {
  if (typeof hex !== 'string' || !/^[0-9a-f]{64}$/i.test(hex)) throw new Error('txid: требуется 64 hex-символа');
  return Buffer.from(hex, 'hex').reverse();
}

// ---------- gRPC ----------
function frame(msg) {
  const head = Buffer.alloc(5);
  head.writeUInt32BE(msg.length, 1);
  return Buffer.concat([head, msg]);
}

function unframe(buf) {
  if (buf.length < 5 || buf[0] !== 0 || buf.readUInt32BE(1) !== buf.length - 5) {
    throw new Error('lightwalletd: повреждённый ответ gRPC');
  }
  return buf.subarray(5);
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
      let httpOk = false;
      let size = 0;
      const timer = setTimeout(() => {
        req.close(http2.constants.NGHTTP2_CANCEL);
        reject(new Error(`lightwalletd ${method}: таймаут`));
      }, this.timeoutMs);
      const grab = (h) => {
        if (h[':status'] !== undefined) httpOk = h[':status'] === 200 && /^application\/grpc\b/i.test(h['content-type']);
        if (h['grpc-status'] !== undefined) status = h['grpc-status'];
      };
      req.on('response', grab);
      req.on('trailers', grab);
      req.on('data', (c) => {
        size += c.length;
        if (size > 4 * 1024 * 1024) {
          req.close(http2.constants.NGHTTP2_CANCEL);
          reject(new Error('lightwalletd: ответ слишком велик'));
        } else chunks.push(c);
      });
      req.on('close', () => { clearTimeout(timer); reject(new Error(`lightwalletd ${method}: соединение закрыто`)); });
      req.on('error', (e) => { clearTimeout(timer); reject(new Error(`lightwalletd ${method}: ${e.message}`)); });
      req.on('end', () => {
        clearTimeout(timer);
        if (!httpOk || status !== '0') {
          const code = /^\d{1,2}$/.test(status) ? Number(status) : null;
          return reject(Object.assign(new Error(`lightwalletd ${method}: gRPC ${code ?? 'нет статуса'}`), { grpcCode: code }));
        }
        try {
          resolve(decodeFields(unframe(Buffer.concat(chunks))));
        } catch (e) { reject(e); }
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
    const height = num(f[1]);
    if (!height) throw new Error('lightwalletd: не удалось получить высоту цепочки');
    return { height, hash: f[2]?.[0].length === 32 ? Buffer.from(f[2][0]).reverse().toString('hex') : '' };
  }

  /** Возвращает { height, size } или null, если сервер такой транзакции не знает. height 0 — в мемпуле. */
  async getTransaction(txid) {
    try {
      const f = await this.unary('GetTransaction', bytesField(3, txidToBytes(txid)));
      if (!Buffer.isBuffer(f[1]?.[0]) || !f[1][0].length) throw new Error('lightwalletd: нет данных транзакции');
      // Sentinel uint64(-1): блок больше не в основной цепочке, а не 18 квинтиллионов подтверждений.
      if (f[2]?.[0] === 0xffffffffffffffffn) return null;
      return { height: num(f[2]), size: f[1][0].length };
    } catch (e) {
      if (e.grpcCode === 5) return null;
      throw e;
    }
  }
}
