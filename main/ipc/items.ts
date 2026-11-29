/* ============================================================
   IPC: item mutations. An item is a month's plan line for a category.
   'item:add' returns the new row; the rest are optimistic. 'item:update' folds
   rename, set-allocated, and set-account. A rename and 'item:move' change the
   category: in every month ('scope' 'all', the default), or from the line's
   month on ('fromMonth'), which splits the category when earlier months have
   it, so those keep the old name and group.
   ============================================================ */
import { ipcMain } from 'electron';
import { getDb } from '../db';
import { guardAsync } from './envelope';
import { dollarsToCents } from '../../database/conversions';
import {
  addItemByName,
  addItemForCategory,
  updateItem,
  deleteItem,
  reorderItems,
  getItemById,
  moveItem,
} from '../../database/repositories/months';
import type { ChangeScope } from '../../database/repositories/categories';

interface ItemPatch {
  name?: string;
  allocated?: number; // dollars
  account?: number | null; // bank_account id
  scope?: ChangeScope; // of a rename
}

export function registerItemIpc(): void {
  /* By name inside a group (the category is reused or created), or by
     'categoryId' for a pick from another month's items. An omitted 'account'
     takes the category's default. */
  ipcMain.handle(
    'item:add',
    (
      _e,
      p: {
        monthId: number;
        groupId: number;
        categoryId?: number | null;
        name?: string;
        allocated?: number;
        account?: number | null;
      }
    ) =>
      guardAsync(async () => {
        const db = getDb();
        const planned_cents = dollarsToCents(p.allocated || 0);
        const id =
          p.categoryId != null
            ? addItemForCategory(db, {
                monthId: p.monthId,
                categoryId: p.categoryId,
                planned_cents,
                bank_account_id: p.account,
              })
            : addItemByName(db, {
                monthId: p.monthId,
                groupId: p.groupId,
                name: p.name || 'New item',
                planned_cents,
                bank_account_id: p.account,
              });
        return getItemById(db, id);
      })
  );

  ipcMain.handle('item:update', (_e, p: { id: number; patch: ItemPatch }) =>
    guardAsync(async () => {
      const f: Record<string, unknown> = {};
      if (p.patch.name !== undefined) f.name = p.patch.name;
      if (p.patch.scope === 'fromMonth') f.scope = 'fromMonth';
      if (p.patch.allocated !== undefined) f.planned_cents = dollarsToCents(p.patch.allocated);
      if (p.patch.account !== undefined) f.bank_account_id = p.patch.account ?? null;
      updateItem(getDb(), p.id, f);
      return { ok: true };
    })
  );

  ipcMain.handle('item:delete', (_e, p: { id: number }) =>
    guardAsync(async () => {
      deleteItem(getDb(), p.id);
      return { ok: true };
    })
  );

  ipcMain.handle('item:reorder', (_e, p: { groupId: number; id: number; targetId: number }) =>
    guardAsync(async () => {
      reorderItems(getDb(), p.groupId, p.id, p.targetId);
      return { ok: true };
    })
  );

  /* Its own channel rather than a field on 'item:update': the reparent and the
     sort_order rewrite in BOTH groups have to land together or not at all. */
  ipcMain.handle(
    'item:move',
    (_e, p: { id: number; toGroupId: number; targetId?: number | null; scope?: ChangeScope }) =>
      guardAsync(async () => {
        moveItem(getDb(), p.id, p.toGroupId, p.targetId ?? null, p.scope === 'fromMonth' ? 'fromMonth' : 'all');
        return { ok: true };
      })
  );
}
