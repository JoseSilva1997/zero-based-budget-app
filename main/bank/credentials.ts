/* ============================================================
   Where the bank connection's secrets live.

   The application's private key, its id and the session (which account ids
   the bank gave out) are kept in userData/bank-connection.bin, encrypted with
   the operating system's keychain through Electron's safeStorage. They are
   NOT in the SQLite file: backups copy that file, and the cloud backup folder
   copies the backups, so a key in the database would leave the machine.

   Without an available keychain nothing is stored and the caller is told why,
   rather than writing a key in the clear. Encryption is injected so the
   logic can be tested without a keychain.
   ============================================================ */
import * as fs from 'fs';
import * as path from 'path';
import type { Credentials, EbSession } from './enableBanking';

export interface Secrets {
  /** Passes encrypt and decrypt: Electron's safeStorage in the app. */
  crypto: {
    isAvailable(): boolean;
    encrypt(plain: string): Buffer;
    decrypt(blob: Buffer): string;
  };
  file: string;
}

export interface Saved {
  credentials: Credentials | null;
  session: EbSession | null;
  /** House Budget account id -> Enable Banking account uid. */
  links: Record<string, string>;
}

const EMPTY: Saved = { credentials: null, session: null, links: {} };

export function secretsFile(userData: string): string {
  return path.join(userData, 'bank-connection.bin');
}

export function readSaved(s: Secrets): Saved {
  if (!fs.existsSync(s.file)) return { ...EMPTY, links: {} };
  if (!s.crypto.isAvailable()) {
    throw new Error('This computer has no keychain available, so the saved bank connection cannot be read.');
  }
  try {
    const parsed = JSON.parse(s.crypto.decrypt(fs.readFileSync(s.file))) as Partial<Saved>;
    return { credentials: parsed.credentials ?? null, session: parsed.session ?? null, links: parsed.links ?? {} };
  } catch {
    throw new Error('The saved bank connection could not be read. Remove it in Settings and set it up again.');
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
