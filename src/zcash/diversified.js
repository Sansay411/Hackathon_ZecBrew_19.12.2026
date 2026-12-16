import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { HttpError } from '../errors.js';

const run = promisify(execFile);
const pending = new Map();

// Один writer на локальный view-only кошелёк: sync, enhance и generate-address.
// Отказ одного процесса не блокирует очередь; межпроцессные транзакции ведёт сам devtool.
export async function withWalletLock(walletDir, task) {
  const resolved = path.resolve(walletDir);
  const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  const previous = pending.get(key) ?? Promise.resolve();
  const current = previous.catch(() => {}).then(task);
  pending.set(key, current);
  try {
    return await current;
  } finally {
    if (pending.get(key) === current) pending.delete(key);
  }
}

// zcash_client_sqlite: 1 = imported (wallet init-fvk), без spend key.
// Не возвращаем и не передаём UFVK в argv при выдаче адреса.
export function assertViewOnly(db, ufvk) {
  const accounts = db.prepare('SELECT id, account_kind, has_spend_key, ufvk FROM accounts LIMIT 2').all();
  const account = accounts[0];
  if (!ufvk || accounts.length !== 1 || account.account_kind !== 1 ||
      account.has_spend_key !== 0 || account.ufvk !== ufvk) {
    throw new Error('Нужен один view-only аккаунт с настроенным UFVK');
  }
  return account.id;
}

export class DevtoolAllocator {
  constructor({ devtoolBin = 'zcash-devtool', walletDir, network, ufvk }, runImpl = run) {
    this.next = () => withWalletLock(walletDir, async () => {
      // Проверяем привязку к тому же аккаунту до и после записи devtool.
      // Кошелёк открываем только для чтения, не держим транзакцию во время CLI.
      const read = (fn) => {
        const db = new DatabaseSync(path.join(walletDir, 'data.sqlite'), { readOnly: true });
        try {
          return fn(db, assertViewOnly(db, ufvk));
        } finally {
          db.close();
        }
      };
      try {
        const suffix = network === 'test' ? 'test' : network === 'main' ? '' : null;
        if (suffix === null || !ufvk?.startsWith('uview' + suffix + '1')) throw new Error();
        const previous = read((db) => db.prepare('SELECT COALESCE(MAX(id), 0) AS last FROM addresses').get().last);
        const { stdout } = await runImpl(devtoolBin, ['wallet', '-w', walletDir, 'generate-address', '-p', 'orchard'],
          { windowsHide: true, timeout: 30_000, maxBuffer: 128 * 1024 });
        const lines = [...stdout.matchAll(/^[ \t]*Address:[ \t]+([a-z0-9]+)[ \t]*\r?$/gm)];
        const address = lines[0]?.[1];
        if (lines.length !== 1 || !address.startsWith('u' + suffix + '1')) throw new Error();

        // zcash_client_sqlite 0.23: external scope = 0, Orchard only = 8,
        // ZIP-32 diversifier index stored as 11 big-endian bytes. No string-derived addresses.
        const row = read((db, accountId) => db.prepare(
          'SELECT id FROM addresses WHERE id > ? AND account_id = ? AND address = ? ' +
          'AND key_scope = 0 AND receiver_flags = 8 AND length(diversifier_index_be) = 11 ' +
          'AND exposed_at_height IS NOT NULL',
        ).get(previous, accountId, address));
        if (!row) throw new Error();
        return address;
      } catch {
        // Ни stdout, ни stderr, ни путь к БД не должны уйти клиенту.
        throw new HttpError(503, 'Не удалось выдать новый адрес Orchard. Проверьте view-only кошелёк и синхронизацию.');
      }
    });
  }
}
