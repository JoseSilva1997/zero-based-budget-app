/* ============================================================
   IPC: group mutations. 'group:add' returns the group, reusing one with the
   same name; the rest are optimistic. 'group:update' folds rename (refused
   onto another group's name), toggle-collapse, set-savings, and the icon and its colour.
   Groups are shared by every month, so add, update and reorder are global;
   'group:delete' takes the group out of ONE month (its plan lines there),
   archiving it if other months still use it and deleting it if none do.
   ============================================================ */
import { ipcMain } from 'electron';
import { getDb } from '../db';
import { guardAsync } from './envelope';
import {
  addGroupByName,
  updateGroup,
  deleteGroup,
  reorderGroups,
  swapGroups,
  getGroupById,
} from '../../database/repositories/months';
import type { GroupKind } from '../../shared/types';

interface GroupPatch {
  name?: string;
  collapsed?: boolean;
  isSavings?: boolean;
  kind?: GroupKind;
  icon?: string | null;
  iconColor?: string | null;
}

export function registerGroupIpc(): void {
  // By name: a group already called that (archived or not) is reused.
  ipcMain.handle('group:add', (_e, p: { monthId: number; name?: string }) =>
    guardAsync(async () => {
      const db = getDb();
      const id = addGroupByName(db, p.name || 'New group');
      return getGroupById(db, id, p.monthId);
    })
  );

  ipcMain.handle('group:update', (_e, p: { id: number; patch: GroupPatch }) =>
    guardAsync(async () => {
      const f: Record<string, unknown> = {};
      if (p.patch.name !== undefined) f.name = p.patch.name;
      if (p.patch.collapsed !== undefined) f.collapsed = p.patch.collapsed ? 1 : 0;
      if (p.patch.kind !== undefined) f.kind = p.patch.kind;
      else if (p.patch.isSavings !== undefined) f.kind = p.patch.isSavings ? 'savings' : 'spend';
      if (p.patch.icon !== undefined) f.icon = p.patch.icon === null ? null : String(p.patch.icon);
      if (p.patch.iconColor !== undefined) f.icon_color = p.patch.iconColor === null ? null : String(p.patch.iconColor);
      updateGroup(getDb(), p.id, f);
      return { ok: true };
    })
  );

  ipcMain.handle('group:delete', (_e, p: { id: number; monthId: number }) =>
    guardAsync(async () => {
      deleteGroup(getDb(), p.id, p.monthId);
      return { ok: true };
    })
  );

  ipcMain.handle(
    'group:reorder',
    (_e, p: { monthId: number; id: number; targetId: number; after: boolean }) =>
      guardAsync(async () => {
        reorderGroups(getDb(), p.id, p.targetId, p.after);
        return { ok: true };
      })
  );

  ipcMain.handle(
    'group:swap',
    (_e, p: { monthId: number; id: number; targetId: number }) =>
      guardAsync(async () => {
        swapGroups(getDb(), p.id, p.targetId);
        return { ok: true };
      })
  );
}
