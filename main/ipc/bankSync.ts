/* ============================================================
   IPC: the bank connection through BankSync (main/bank/). Every channel
   answers with the usual envelope. The API key never goes back to the
   renderer.

   'bank-sync:status'   -> BankSyncStatus.
   'bank-sync:saveKey'  { apiKey } -> BankSyncStatus. Checked by listing the
                          accounts it can read, then kept in the OS keychain,
                          not the database.
   'bank-sync:refresh'  -> BankSyncStatus. Lists the accounts again.
   'bank-sync:link'     { key, accountId | null } -> BankSyncStatus. Which of
                          your accounts a bank account fetches into.
   'bank-sync:rename'   { key, name } -> BankSyncStatus. The bank account's
                          name in this app, kept with the links; an empty
                          name restores BankSync's label.
   'bank-sync:forget'   -> BankSyncStatus. Removes the key, names and links.
   'bank-sync:fetch'    { monthId, accountId, from?, to?, keys? } -> ImportAddedFile.
                          The account's transactions (from every bank account
                          linked to it, or just 'keys') from 'from' ("YYYY-MM-DD";
                          the 1st of the month when left out, never before
                          the 1st of the month before) to 'to' (the month's
                          end or today when left out, never after either),
                          added to the month's pending upload like a
                          statement. A date outside its range is refused.
   ============================================================ */
import { app, ipcMain, safeStorage } from 'electron';
import { getDb } from '../db';
import { guardAsync } from './envelope';
import { addSyncedRows } from '../../database/repositories/imports';
import { BankSyncClient } from '../bank/banksync';
import { secretsFile } from '../bank/credentials';
import { createBankSync, type BankSyncStatus } from '../bank/sync';
import type { ImportAddedFile } from '../../shared/types';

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
    client: (apiKey) => new BankSyncClient(apiKey),
    now: () => new Date(),
  });

  ipcMain.handle('bank-sync:status', () => guardAsync(async (): Promise<BankSyncStatus> => sync.status()));
  ipcMain.handle('bank-sync:saveKey', (_e, p: { apiKey: string }) => guardAsync(async () => sync.saveKey(p?.apiKey)));
  ipcMain.handle('bank-sync:refresh', () => guardAsync(async () => sync.refresh()));
  ipcMain.handle('bank-sync:link', (_e, p: { key: string; accountId: number | null }) =>
    guardAsync(async () => sync.link(String(p.key), p.accountId === null ? null : Number(p.accountId))));
  ipcMain.handle('bank-sync:rename', (_e, p: { key: string; name: string }) =>
    guardAsync(async () => sync.rename(String(p.key), String(p.name ?? ''))));
  ipcMain.handle('bank-sync:forget', () => guardAsync(async () => sync.forget()));

  ipcMain.handle('bank-sync:fetch', (_e, p: { monthId: number; accountId: number; from?: string | null; to?: string | null; keys?: string[] | null }) =>
    guardAsync(async (): Promise<ImportAddedFile> => {
      const db = getDb();
      const month = db.prepare(`SELECT month FROM budget_months WHERE id = ?`).get(p.monthId) as
        | { month: string } | undefined;
      if (!month) throw new Error('That month is no longer in your budget, so nothing was fetched.');
      const rows = await sync.fetchRows(Number(p.accountId), month.month, p.from ?? null, p.to ?? null, p.keys ?? null);
      return addSyncedRows(db, {
        monthId: p.monthId,
        accountId: Number(p.accountId),
        filename: `Bank, ${month.month}`,
        rows,
      });
    }));
}
