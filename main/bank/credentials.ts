/* ============================================================
   Where the bank connection's secrets live.

   The BankSync API key, the accounts it last saw, the names you gave them
   and which of your accounts each one fetches into are kept in userData/bank-connection.bin, encrypted
   with the operating system's keychain through Electron's safeStorage. They
   are NOT in the SQLite file: backups copy that file, and the cloud backup
   folder copies the backups, so a key in the database would leave the
   machine.

   Without an available keychain nothing is stored and the caller is told why,
   rather than writing a key in the clear. Encryption is injected so the
   logic can be tested without a keychain.
   ============================================================ */
import * as fs from 'fs';
import * as path from 'path';
import type { BsAccount } from './banksync';

export interface Secrets {
  /** Electron's safeStorage in the app; a fake in the tests. */
  crypto: {
    isAvailable(): boolean;
    encrypt(plain: string): Buffer;
    decrypt(blob: Buffer): string;
  };
  file: string;
}

export interface Saved {
  apiKey: string | null;
  /** The accounts the key could see when last asked. */
  accounts: BsAccount[];
  /** House Budget account id -> the BankSync account keys ("bankId/accountId")
   *  that fetch into it. A bank can split money into pots, each its own
   *  BankSync account, so one account can take several. */
  links: Record<string, string[]>;
  /** BankSync account key -> the name the user gave it, shown instead of
   *  BankSync's own label. Optional: files saved before renaming existed
   *  have none. */
  names?: Record<string, string>;
}

const empty = (): Saved => ({ apiKey: null, accounts: [], links: {}, names: {} });

export function secretsFile(userData: string): string {
  return path.join(userData, 'bank-connection.bin');
}

/** The links as saved. Files from before pots hold one key per account (a
 *  string); it becomes a list of one. */
function readLinks(raw: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [acct, v] of Object.entries(raw as Record<string, unknown>)) {
    const keys = (Array.isArray(v) ? v : [v]).filter((k): k is string => typeof k === 'string' && k !== '');
    if (keys.length) out[acct] = keys;
  }
  return out;
}

export function readSaved(s: Secrets): Saved {
  if (!fs.existsSync(s.file)) return empty();
  if (!s.crypto.isAvailable()) {
    throw new Error('This computer has no keychain available, so the saved bank connection cannot be read.');
  }
  try {
    const parsed = JSON.parse(s.crypto.decrypt(fs.readFileSync(s.file))) as Partial<Saved>;
    return { apiKey: parsed.apiKey ?? null, accounts: parsed.accounts ?? [], links: readLinks(parsed.links), names: parsed.names ?? {} };
  } catch {
    throw new Error('The saved bank connection could not be read. Remove it in Settings and add the key again.');
  }
}

export function writeSaved(s: Secrets, saved: Saved): void {
  if (!s.crypto.isAvailable()) {
    throw new Error(
      'This computer has no keychain to keep the key in (on Linux, a secret service such as GNOME Keyring or KWallet). It was not saved.');
  }
  fs.mkdirSync(path.dirname(s.file), { recursive: true });
  const tmp = `${s.file}.tmp`;
  fs.writeFileSync(tmp, s.crypto.encrypt(JSON.stringify(saved)), { mode: 0o600 });
  fs.renameSync(tmp, s.file);
}

export function clearSaved(s: Secrets): void {
  fs.rmSync(s.file, { force: true });
}
