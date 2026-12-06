/* ============================================================
   IPC: group mutations. Groups are global (name, icon, kind, order are
   shared by every month), and each month adopts the ones it shows.
   'group:add' adopts a group into ONE month, reusing a group with the same
   name or making a new one, and returns it. 'group:unadopted' lists the
   groups a month has not adopted, for the Add group field to offer.
   'group:update' folds rename (refused onto another group's name),
   toggle-collapse, set-savings, and the icon and its colour; it, reorder,
   swap and move (into a column, before a card or at its end) are global. 'group:delete' un-adopts the group from ONE month (its plan
   lines there go too); a group no month adopts and no category uses is
   deleted.
   ============================================================ */
import { ipcMain } from 'electron';
import { getDb } from '../db';
import { guardAsync } from './envelope';
import {
  addGroupToMonth,
  listUnadoptedGroups,
  updateGroup,
  deleteGroup,
  reorderGroups,
  swapGroups,
  moveGroupTo,
  getGroupById,
} from '../../database/repositories/months';
import type { GroupKind, GroupOption } from '../../shared/types';

interface GroupPatch {
  name?: string;
  collapsed?: boolean;
  isSavings?: boolean;
  kind?: GroupKind;
  icon?: string | null;
  iconColor?: string | null;
}

export function registerGroupIpc(): void {
  // By name: a group already called that is adopted rather than duplicated.
  ipcMain.handle('group:add', (_e, p: { monthId: number; name?: string }) =>
    guardAsync(async () => {
      const db = getDb();
      const id = addGroupToMonth(db, p.monthId, p.name || 'New group');
      return getGroupById(db, id, p.monthId);
    })
  );

  ipcMain.handle('group:unadopted', (_e, p: { monthId: number }) =>
    guardAsync(async (): Promise<GroupOption[]> =>
      listUnadoptedGroups(getDb(), p.monthId).map((g) => ({
        id: g.id,
        name: g.name,
        icon: g.icon,
        iconColor: g.icon_color,
        kind: g.kind,
      }))
    )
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

  ipcMain.handle(
    'group:move',
    (_e, p: { monthId: number; id: number; column: number; beforeId: number | null }) =>
      guardAsync(async () => {
        moveGroupTo(getDb(), p.id, p.column, p.beforeId == null ? null : Number(p.beforeId));
        return { ok: true };
      })
  );
}
