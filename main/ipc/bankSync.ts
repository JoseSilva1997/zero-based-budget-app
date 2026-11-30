/* ============================================================
   IPC: the bank connection (main/bank/). Every channel answers with the
   usual envelope. The application's key never goes back to the renderer:
   'bank-sync:status' reports only the application id.

   'bank-sync:status'            -> BankSyncStatus.
   'bank-sync:saveCredentials'   { appId, privateKeyPem } -> BankSyncStatus.
                                   Kept in the OS keychain, not the database.
   'bank-sync:banks'             { country } -> string[]: the banks Enable
                                   Banking reaches there.
   'bank-sync:connect'           { bank, country } -> BankSyncStatus. Opens the
                                   bank's login in the browser and resolves when
                                   the person has finished (or refuses: denied,
                                   cancelled, timed out).
   'bank-sync:cancel'            -> { ok: true }. Ends a login in progress.
   'bank-sync:link'              { uid, accountId | null } -> BankSyncStatus.
                                   Which of your accounts a bank account is.
   'bank-sync:disconnect'        -> BankSyncStatus. Closes the bank connection.
   'bank-sync:forget'            -> BankSyncStatus. Also forgets the key.
   'bank-sync:fetch'             { monthId, accountId } -> ImportAddedFile. The
                                   account's transactions for the month (and the
                                   month before), added to the month's pending
                                   upload like a statement.
   ============================================================ */
import { app, ipcMain, safeStorage, shell } from 'electron';
import { getDb } from '../db';
import { guardAsync } from './envelope';
import { addSyncedRows } from '../../database/repositories/imports';
import { EnableBankingClient } from '../bank/enableBanking';
import { secretsFile } from '../bank/credentials';
import { createBankSync, type BankSyncStatus } from '../bank/sync';
import { waitForBankCallback } from '../bankCallback';
import type { ImportAddedFile } from '../../shared/types';

const OK = { ok: true } as const;

export function registerBankSyncIpc(): void {
  const sync = createBankSync({
    secrets: {
      file: secretsFile(app.getPath('userData')),
      crypto: {
        isAvailable: () => safeStorage.isEncryptionAvailable(),
        encrypt: (plain) => safeStorage.encryptString(plain),
        decrypt: (blob) => safeStorage.decryptString(blob),
      },
    },
    client: (creds) => new EnableBankingClient(creds),
    openUrl: (url) => shell.openExternal(url),
    waitForCode: (o) => waitForBankCallback({ state: o.state, signal: o.signal, onListening: () => o.onListening() }),
    now: () => new Date(),
  });

  ipcMain.handle('bank-sync:status', () => guardAsync(async (): Promise<BankSyncStatus> => sync.status()));
  ipcMain.handle('bank-sync:saveCredentials', (_e, p: { appId: string; privateKeyPem: string }) =>
    guardAsync(async () => sync.saveCredentials(p)));
  ipcMain.handle('bank-sync:banks', (_e, p: { country: string }) =>
    guardAsync(async () => sync.banks(p?.country)));
  ipcMain.handle('bank-sync:connect', (_e, p: { bank: string; country: string }) =>
    guardAsync(async () => sync.connect(p)));
  ipcMain.handle('bank-sync:cancel', () => guardAsync(async () => { sync.cancel(); return OK; }));
  ipcMain.handle('bank-sync:link', (_e, p: { uid: string; accountId: number | null }) =>
    guardAsync(async () => sync.link(String(p.uid), p.accountId === null ? null : Number(p.accountId))));
  ipcMain.handle('bank-sync:disconnect', () => guardAsync(async () => sync.disconnect()));
  ipcMain.handle('bank-sync:forget', () => guardAsync(async () => sync.forgetEverything()));

  ipcMain.handle('bank-sync:fetch', (_e, p: { monthId: number; accountId: number }) =>
    guardAsync(async (): Promise<ImportAddedFile> => {
      const db = getDb();
      const month = db.prepare(`SELECT month FROM budget_months WHERE id = ?`).get(p.monthId) as
        | { month: string } | undefined;
      if (!month) throw new Error('That month is no longer in your budget, so nothing was fetched.');
      const rows = await sync.fetchRows(Number(p.accountId), month.month);
      return addSyncedRows(db, {
        monthId: p.monthId,
        accountId: Number(p.accountId),
        filename: `Bank, ${month.month}`,
        rows,
      });
    }));
}
