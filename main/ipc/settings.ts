/* ============================================================
   IPC: settings:update - persists currency / theme / autoBackup /
   sidebarCollapsed / lockTransfers / dashboardCards to app_meta.
   (lastBackup is owned by the backup flow, not the renderer.)
   ============================================================ */
import { ipcMain } from 'electron';
import { getDb } from '../db';
import { guardAsync } from './envelope';
import { isCurrencySymbol, setMeta } from '../../database/repositories/meta';
import { writeDashboardCards } from '../../database/repositories/dashboardCards';
import type { AutoBackupMode, DashboardCard } from '../../shared/types';

interface SettingsPatch {
  currency?: string;
  theme?: string;
  autoBackup?: AutoBackupMode;
  sidebarCollapsed?: boolean;
  lockTransfers?: boolean;
  dashboardCards?: DashboardCard[];
}

export function registerSettingsIpc(): void {
  ipcMain.handle('settings:update', (_e, p: { patch: SettingsPatch }) =>
    guardAsync(async () => {
      // Checked before anything is written, so a bad patch changes nothing.
      const mode = p.patch.autoBackup;
      if (mode !== undefined && mode !== 'off' && mode !== 'onclose') {
        throw new Error(`Unknown automatic backup setting: ${String(mode)}`);
      }
      const currency = p.patch.currency;
      if (currency !== undefined && !isCurrencySymbol(currency)) {
        throw new Error(`Unknown currency symbol: ${String(currency)}`);
      }
      const db = getDb();
      // First of the writes: it is the one that can refuse, and a refusal
      // must leave the rest of the patch unwritten too.
      if (p.patch.dashboardCards !== undefined) writeDashboardCards(db, p.patch.dashboardCards);
      if (p.patch.currency !== undefined) setMeta(db, 'currency', p.patch.currency);
      if (p.patch.theme !== undefined) setMeta(db, 'theme', p.patch.theme);
      if (p.patch.autoBackup !== undefined) setMeta(db, 'autoBackup', p.patch.autoBackup);
      if (p.patch.sidebarCollapsed !== undefined)
        setMeta(db, 'sidebarCollapsed', p.patch.sidebarCollapsed ? '1' : '0');
      if (p.patch.lockTransfers !== undefined) setMeta(db, 'lockTransfers', p.patch.lockTransfers ? '1' : '0');
      return { ok: true };
    })
  );
}
