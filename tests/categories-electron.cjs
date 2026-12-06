/* ============================================================
   Category test: groups and categories are month-independent, and a month
   holds plan lines (budget_items) that point at a category. Builds an
   in-memory DB from the committed schema + triggers (then runs migrations to
   mirror a real DB) and drives the repository the way the IPC handlers do:
   adding by name reuses a category, renames and moves apply to every month,
   deleting a line prunes a category nothing references, and merging one
   category into another folds their lines together.

   Requires a prior `npm run build` (loads build/database/**).
   Run with (ELECTRON_RUN_AS_NODE must be unset so require('electron').app works):
     npx electron tests/categories-electron.cjs
   ============================================================ */
const { app, ipcMain } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

// Before anything reads it: the IPC block opens a real database under
// userData, and this run must not touch the real one.
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-categories-test-'));
app.setPath('userData', path.join(sandbox, 'userData'));

app.disableHardwareAcceleration();

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
function eq(a, b, msg) {
  const ja = JSON.stringify(a);
  const jb = JSON.stringify(b);
  if (ja !== jb) throw new Error(`${msg}: got ${ja}, want ${jb}`);
}
// A refusal is only useful if it says the right thing, so assert on the copy.
function throws(fn, needle, msg) {
  try {
    fn();
  } catch (err) {
    const text = String((err && err.message) || err);
    if (!text.includes(needle)) throw new Error(`${msg}: refused with "${text}"`);
    return;
  }
  throw new Error(`${msg}: expected a refusal, got none`);
}

const root = path.join(__dirname, '..');
const b = (...p) => require(path.join(root, 'build', 'database', ...p));

function freshDb() {
  const Database = require('better-sqlite3');
  const { runMigrations } = b('migrations.js');
  const db = new Database(':memory:');
  db.pragma('foreign_keys = ON');
  db.exec(fs.readFileSync(path.join(root, 'database', 'schema.sql'), 'utf8'));
  db.exec(fs.readFileSync(path.join(root, 'database', 'triggers.sql'), 'utf8'));
  db.pragma('user_version = 1');
  runMigrations(db);
  return db;
}

/** The month as the renderer sees it: group name -> item names, in order. */
function shape(months, db, monthId) {
  return months.getMonthTree(db, monthId).groups.map((g) => [g.name, g.items.map((i) => i.name)]);
}

app.whenReady().then(async () => {
  let code = 0;
  try {
    const months = b('repositories', 'months.js');
    const categories = b('repositories', 'categories.js');

    /* ---- adding by name creates a category and a plan line ---- */
    {
      const db = freshDb();
      const sep = months.insertMonth(db, '2026-09');
      const bills = months.insertGroup(db, { name: 'Bills', kind: 'spend', sort_order: 0, collapsed: 0 });
      const rent = months.addItemByName(db, { monthId: sep, groupId: bills, name: 'Rent', planned_cents: 100000 });
      eq(shape(months, db, sep), [['Bills', ['Rent']]], 'new item shows under its group');
      const item = months.getItemById(db, rent);
      eq(item.allocated, 1000, 'plan line carries the planned amount');
      assert(item.category_id != null, 'plan line points at a category');
      db.close();
    }

    /* ---- the same name in another month is the same category ---- */
    {
      const db = freshDb();
      const sep = months.insertMonth(db, '2026-09');
      const oct = months.insertMonth(db, '2026-10');
      const bills = months.insertGroup(db, { name: 'Bills', kind: 'spend', sort_order: 0, collapsed: 0 });
      const a = months.addItemByName(db, { monthId: sep, groupId: bills, name: 'Groceries' });
      const b2 = months.addItemByName(db, { monthId: oct, groupId: bills, name: '  groceries ' });
      eq(months.getItemById(db, b2).category_id, months.getItemById(db, a).category_id, 'reused across months');
      eq(months.getItemById(db, b2).name, 'Groceries', 'and keeps the category\'s name');

      // A second line for it in the same month is refused, not duplicated.
      throws(
        () => months.addItemByName(db, { monthId: oct, groupId: bills, name: 'GROCERIES' }),
        '"Groceries" is already in this month',
        'duplicate in one month refused'
      );
      eq(shape(months, db, oct), [['Bills', ['Groceries']]], 'refused add changed nothing');
      db.close();
    }

    /* ---- renaming an item renames its category, in every month ---- */
    {
      const db = freshDb();
      const sep = months.insertMonth(db, '2026-09');
      const oct = months.insertMonth(db, '2026-10');
      const bills = months.insertGroup(db, { name: 'Bills', kind: 'spend', sort_order: 0, collapsed: 0 });
      months.addItemByName(db, { monthId: sep, groupId: bills, name: 'Food' });
      months.addItemByName(db, { monthId: sep, groupId: bills, name: 'Rent' });
      const octFood = months.addItemByName(db, { monthId: oct, groupId: bills, name: 'Food' });

      months.updateItem(db, octFood, { name: 'Groceries' });
      eq(shape(months, db, sep), [['Bills', ['Groceries', 'Rent']]], 'the past month shows the new name');
      eq(shape(months, db, oct), [['Bills', ['Groceries']]], 'this month shows the new name');

      // Into a name another category in the group already has: that is a merge,
      // which has its own place, so the rename is refused and says where.
      throws(() => months.updateItem(db, octFood, { name: ' rent' }), 'merge', 'rename onto another category refused');
      throws(() => months.updateItem(db, octFood, { name: ' rent' }), 'Settings', 'refusal points at Settings');
      eq(shape(months, db, sep), [['Bills', ['Groceries', 'Rent']]], 'refused rename changed nothing');
      // A change of case or spacing on its own name is just a rename.
      months.updateItem(db, octFood, { name: 'groceries' });
      eq(months.getItemById(db, octFood).name, 'groceries', 'recasing its own name is allowed');
      db.close();
    }

    /* ---- moving an item to another group moves its category, in every month ---- */
    {
      const db = freshDb();
      const sep = months.insertMonth(db, '2026-09');
      const oct = months.insertMonth(db, '2026-10');
      const bills = months.insertGroup(db, { name: 'Bills', kind: 'spend', sort_order: 0, collapsed: 0 });
      const home = months.insertGroup(db, { name: 'Home', kind: 'spend', sort_order: 1, collapsed: 0 });
      months.addItemByName(db, { monthId: sep, groupId: bills, name: 'Power' });
      months.addItemByName(db, { monthId: sep, groupId: home, name: 'Cleaning' });
      months.addItemByName(db, { monthId: oct, groupId: home, name: 'Cleaning' });
      const octPower = months.addItemByName(db, { monthId: oct, groupId: bills, name: 'Power' });

      months.moveItem(db, octPower, home, null);
      // Bills is left with no category, but both months adopted it: it stays,
      // empty, until each month drops it.
      eq(shape(months, db, oct), [['Bills', []], ['Home', ['Cleaning', 'Power']]], 'moved in this month; the emptied group stays');
      eq(shape(months, db, sep), [['Bills', []], ['Home', ['Cleaning', 'Power']]], 'and in the past month');
      months.deleteGroup(db, bills, oct);
      months.deleteGroup(db, bills, sep);
      eq(db.prepare(`SELECT COUNT(*) n FROM budget_groups WHERE id = ?`).get(bills).n, 0, 'dropped by every month, the emptied group is deleted');

      // The destination already has an item by that name: refused, as a rename would be.
      const bills2 = months.insertGroup(db, { name: 'Bills', kind: 'spend', sort_order: 0, collapsed: 0 });
      months.addItemByName(db, { monthId: oct, groupId: bills2, name: 'Water' });
      const homeWater = months.addItemByName(db, { monthId: sep, groupId: home, name: 'water' });
      throws(() => months.moveItem(db, homeWater, bills2, null), 'merge the categories in Settings', 'move onto a same-named item refused');
      eq(shape(months, db, sep), [['Home', ['Cleaning', 'Power', 'water']]], 'refused move changed nothing');
      db.close();
    }

    /* ---- renaming from this month on splits the category at that month ---- */
    {
      const db = freshDb();
      const accounts = b('repositories', 'accounts.js');
      const joint = accounts.insertAccount(db, { name: 'Joint', kind: 'joint', owner_member_id: null, sort_order: 0, color: null });
      const sep = months.insertMonth(db, '2026-09');
      const oct = months.insertMonth(db, '2026-10');
      const nov = months.insertMonth(db, '2026-11');
      const dec = months.insertMonth(db, '2026-12');
      const travel = months.insertGroup(db, { name: 'Travel', kind: 'spend', sort_order: 0, collapsed: 0 });
      const line = (m, name) => months.addItemByName(db, { monthId: m, groupId: travel, name, planned_cents: 20000, bank_account_id: joint });
      const entry = (it, day) => months.insertActualEntry(db, { budget_item_id: it, spent_on: day, amount_cents: 1500, name: 'Ferry', note: null });
      const sepTrip = line(sep, 'Lakeside');
      const octTrip = line(oct, 'Lakeside');
      const novTrip = line(nov, 'Lakeside');
      const decTrip = line(dec, 'Lakeside');
      const novHotel = line(nov, 'Hotel');
      entry(sepTrip, '2026-09-04');
      entry(octTrip, '2026-10-06');
      entry(novTrip, '2026-11-02');
      entry(novTrip, '2026-11-09');
      const old = months.getItemById(db, octTrip).category_id;
      const hotel = months.getItemById(db, novHotel).category_id;
      // One upload per month, each with a row categorised as the trip: imported
      // for the past months, still staged for November and December.
      const acct = joint;
      [[1, sep, 'imported'], [2, oct, 'imported'], [3, nov, 'pending'], [4, dec, 'pending']].forEach(([id, m, status]) => {
        db.prepare(`INSERT INTO import_batches (id, budget_month_id, status) VALUES (?, ?, ?)`).run(id, m, status);
        db.prepare(`INSERT INTO import_files (id, batch_id, bank_account_id, filename, file_hash) VALUES (?, ?, ?, 'f.csv', ?)`).run(id, id, acct, 'h' + id);
        db.prepare(
          `INSERT INTO import_rows (id, file_id, row_index, raw, descriptor_raw, descriptor_clean, category_id, teaches) VALUES (?, ?, 0, '{}', 'FERRY', 'FERRY', ?, 1)`
        ).run(id, id, old);
      });
      const rowCat = (id) => db.prepare(`SELECT category_id FROM import_rows WHERE id = ?`).get(id).category_id;
      const totals = [sep, oct, nov, dec].map((m) => months.monthTotals(db, m));

      // Whether the line has history before its month is what the question hangs on.
      eq(categories.hasEarlierLine(db, old, nov), true, 'November has the trip in earlier months');
      eq(categories.hasEarlierLine(db, old, sep), false, 'September has nothing before it');
      eq(months.getItemById(db, novTrip).inEarlierMonths, true, 'the plan line read says so');
      eq(months.getItemById(db, sepTrip).inEarlierMonths, false, 'and says so when there is none');

      // A clash refuses the split as it refuses an every-month rename, and leaves no trace.
      const catCount = () => db.prepare(`SELECT COUNT(*) n FROM categories`).get().n;
      const before = catCount();
      throws(() => months.updateItem(db, novTrip, { name: ' hotel', scope: 'fromMonth' }), 'merge the categories in Settings', 'split onto a taken name refused');
      eq(catCount(), before, 'the refused split made no category');
      eq(months.getItemById(db, novTrip).category_id, old, 'and moved no line');

      months.updateItem(db, novTrip, { name: 'Harbour Tickets', scope: 'fromMonth' });
      eq(shape(months, db, sep), [['Travel', ['Lakeside']]], 'September keeps the old name');
      eq(shape(months, db, oct), [['Travel', ['Lakeside']]], 'October keeps the old name');
      eq(shape(months, db, nov), [['Travel', ['Harbour Tickets', 'Hotel']]], 'November reads the new name');
      eq(shape(months, db, dec), [['Travel', ['Harbour Tickets']]], 'and so does December');
      const fresh = months.getItemById(db, novTrip).category_id;
      assert(fresh !== old, 'November now has a category of its own');
      eq(months.getItemById(db, decTrip).category_id, fresh, 'December follows November');
      eq(months.getItemById(db, octTrip).category_id, old, 'October stays on the old category');
      const c = categories.getCategory(db, fresh);
      const o = categories.getCategory(db, old);
      eq([c.group_id, c.bank_account_id, c.archived], [travel, joint, 0], 'same group and default account, not archived');
      eq([o.name, o.archived], ['Lakeside', 0], 'the old category keeps its name and stays usable');
      eq(c.sort_order, o.sort_order + 1, 'the new category sits just after the old one');
      assert(categories.getCategory(db, hotel).sort_order > c.sort_order, 'and the categories after it make room');
      eq(months.getItemById(db, novTrip).actuals.length, 2, 'November\'s entries stay on its line');
      eq(months.getItemById(db, octTrip).actuals.length, 1, 'October\'s entries are untouched');
      eq([1, 2, 3, 4].map(rowCat), [old, old, fresh, fresh], 'upload rows from November on follow, earlier ones stay');
      eq([sep, oct, nov, dec].map((m) => months.monthTotals(db, m)), totals, 'no month\'s totals moved');
      eq(months.getItemById(db, novTrip).inEarlierMonths, false, 'the new category has no history before November');
      eq(db.pragma('foreign_key_check'), [], 'no dangling references');

      // With nothing earlier to keep, "from this month on" is every month: no split.
      const count = catCount();
      months.updateItem(db, sepTrip, { name: 'Lakeside Weekend', scope: 'fromMonth' });
      eq(catCount(), count, 'renaming the first month of a category does not split it');
      eq(shape(months, db, oct), [['Travel', ['Lakeside Weekend']]], 'it renames every month of it');
      // A change of case or spacing only is the same name, so it is not split either.
      months.updateItem(db, octTrip, { name: 'lakeside weekend', scope: 'fromMonth' });
      eq([catCount(), months.getItemById(db, sepTrip).name], [count, 'lakeside weekend'], 'a recase renames every month');
      db.close();
    }

    /* ---- moving from this month on splits the category into the new group ---- */
    {
      const db = freshDb();
      const sep = months.insertMonth(db, '2026-09');
      const oct = months.insertMonth(db, '2026-10');
      const nov = months.insertMonth(db, '2026-11');
      const travel = months.insertGroup(db, { name: 'Travel', kind: 'spend', sort_order: 0, collapsed: 0 });
      const fun = months.insertGroup(db, { name: 'Fun', kind: 'spend', sort_order: 1, collapsed: 0 });
      months.addItemByName(db, { monthId: sep, groupId: travel, name: 'Lakeside' });
      const octTrip = months.addItemByName(db, { monthId: oct, groupId: travel, name: 'Lakeside' });
      months.addItemByName(db, { monthId: oct, groupId: fun, name: 'Cinema' });
      months.addItemByName(db, { monthId: nov, groupId: fun, name: 'Cinema' });
      const novTrip = months.addItemByName(db, { monthId: nov, groupId: travel, name: 'Lakeside' });
      const old = months.getItemById(db, octTrip).category_id;

      months.moveItem(db, octTrip, fun, null, 'fromMonth');
      eq(shape(months, db, sep), [['Travel', ['Lakeside']]], 'September keeps it in Travel, and never adopted Fun');
      eq(shape(months, db, oct), [['Travel', []], ['Fun', ['Cinema', 'Lakeside']]], 'October has it in Fun');
      eq(shape(months, db, nov), [['Travel', []], ['Fun', ['Cinema', 'Lakeside']]], 'and so does November, at the end');
      const fresh = months.getItemById(db, octTrip).category_id;
      assert(fresh !== old, 'a new category');
      eq(categories.getCategory(db, fresh).group_id, fun, 'in Fun');
      eq(categories.getCategory(db, old).group_id, travel, 'the old one stays in Travel');
      eq(months.getItemById(db, novTrip).category_id, fresh, 'November follows October');

      // The destination already has that name: refused, as an every-month move is.
      months.addItemByName(db, { monthId: sep, groupId: travel, name: 'Rent' });
      const novRent = months.addItemByName(db, { monthId: nov, groupId: travel, name: 'Rent' });
      months.addItemByName(db, { monthId: sep, groupId: fun, name: 'rent' });
      const catCount = () => db.prepare(`SELECT COUNT(*) n FROM categories`).get().n;
      const before = catCount();
      throws(() => months.moveItem(db, novRent, fun, null, 'fromMonth'), 'merge the categories in Settings', 'split move onto a taken name refused');
      eq(shape(months, db, nov), [['Travel', ['Rent']], ['Fun', ['Cinema', 'Lakeside']]], 'the refused move changed nothing');
      eq(catCount(), before, 'and made no category');

      // With nothing earlier to keep it moves the category, as every month would.
      const octBus = months.addItemByName(db, { monthId: oct, groupId: travel, name: 'Bus' });
      const novBus = months.addItemByName(db, { monthId: nov, groupId: travel, name: 'Bus' });
      const bus = months.getItemById(db, octBus).category_id;
      months.moveItem(db, octBus, fun, null, 'fromMonth');
      eq([months.getItemById(db, octBus).category_id, months.getItemById(db, novBus).category_id], [bus, bus], 'no split without history');
      eq(categories.getCategory(db, bus).group_id, fun, 'the category itself moved');
      eq(db.pragma('foreign_key_check'), [], 'no dangling references');
      db.close();
    }

    /* ---- deleting a line; the category goes once nothing refers to it ---- */
    {
      const db = freshDb();
      const sep = months.insertMonth(db, '2026-09');
      const oct = months.insertMonth(db, '2026-10');
      const bills = months.insertGroup(db, { name: 'Bills', kind: 'spend', sort_order: 0, collapsed: 0 });
      const sepGym = months.addItemByName(db, { monthId: sep, groupId: bills, name: 'Gym' });
      const octGym = months.addItemByName(db, { monthId: oct, groupId: bills, name: 'Gym' });
      months.insertActualEntry(db, { budget_item_id: octGym, spent_on: '2026-10-02', amount_cents: 3000, name: 'Fee', note: null });
      const gymCat = months.getItemById(db, octGym).category_id;
      const catCount = () => db.prepare(`SELECT COUNT(*) n FROM categories`).get().n;

      months.deleteItem(db, octGym);
      eq(shape(months, db, oct), [['Bills', []]], 'gone from this month; the group still shows, empty');
      eq(db.prepare(`SELECT COUNT(*) n FROM budget_item_actual_entries`).get().n, 0, 'its entries went with it');
      eq(shape(months, db, sep), [['Bills', ['Gym']]], 'the other month keeps its line');
      eq(months.getItemById(db, sepGym).category_id, gymCat, 'so the category stays');

      months.deleteItem(db, sepGym);
      eq(catCount(), 0, 'its last line gone, the category is deleted');
      eq(shape(months, db, sep), [['Bills', []]], 'its group stays, empty: the month adopted it, not only its lines');
      db.close();
    }

    /* ---- a month shows exactly the groups it has adopted ---- */
    {
      const db = freshDb();
      const groupCount = () => db.prepare(`SELECT COUNT(*) n FROM budget_groups`).get().n;
      const sep = months.insertMonth(db, '2026-09');
      const bills = months.addGroupToMonth(db, sep, 'Bills');
      const fun = months.addGroupToMonth(db, sep, 'Fun');
      months.addItemByName(db, { monthId: sep, groupId: bills, name: 'Rent' });
      eq(shape(months, db, sep), [['Bills', ['Rent']], ['Fun', []]], 'a month shows the groups it adopted, an empty one too');

      // Start empty: no group at all, every global group on offer.
      const oct = months.insertMonth(db, '2026-10');
      eq(shape(months, db, oct), [], 'a month created empty lists no groups');
      eq(months.listUnadoptedGroups(db, oct).map((g) => g.name), ['Bills', 'Fun'], 'every global group is on offer to it');
      eq(months.listUnadoptedGroups(db, sep).map((g) => g.name), [], 'and none to a month that has them all');

      // Copying adopts the source month's groups, an empty one included.
      const nov = months.copyMonth(db, sep, '2026-11', { copyIncome: false });
      eq(shape(months, db, nov), [['Bills', ['Rent']], ['Fun', []]], "a copied month lists the source's groups");

      // Adopting an existing group by name reuses it, in that month only.
      eq(months.addGroupToMonth(db, oct, '  fun '), fun, 'adopting by name, however typed, reuses the group');
      eq(groupCount(), 2, 'so no duplicate is made');
      eq(shape(months, db, oct), [['Fun', []]], 'October now shows it');
      eq(months.listUnadoptedGroups(db, oct).map((g) => g.name), ['Bills'], 'and is offered only the rest');
      const dec = months.insertMonth(db, '2026-12');
      eq(shape(months, db, dec), [], 'another month is not given it');
      eq(months.addGroupToMonth(db, oct, 'Fun'), fun, 'adopting a group twice is harmless');
      eq(shape(months, db, oct), [['Fun', []]], 'and shows it once');

      // A new name is a new global group, adopted by this month only.
      const car = months.addGroupToMonth(db, dec, 'Car');
      eq(shape(months, db, dec), [['Car', []]], 'a new name makes a group for this month');
      eq(shape(months, db, oct), [['Fun', []]], 'without adding it anywhere else');

      // Un-adopting takes it out of this month only.
      months.deleteGroup(db, bills, nov);
      eq(shape(months, db, nov), [['Fun', []]], 'un-adopted from November, with its lines there');
      eq(shape(months, db, sep), [['Bills', ['Rent']], ['Fun', []]], 'September keeps it and its line');
      eq(months.getGroupById(db, bills).name, 'Bills', 'the global group stays');
      eq(db.prepare(`SELECT archived FROM budget_groups WHERE id = ?`).get(bills).archived, 0, 'and is not archived');
      eq(months.listUnadoptedGroups(db, nov).map((g) => g.name), ['Bills', 'Car'], 'November is offered it back');
      months.deleteGroup(db, fun, oct);
      eq(shape(months, db, oct), [], 'an empty group un-adopted leaves the month');
      eq(shape(months, db, sep), [['Bills', ['Rent']], ['Fun', []]], 'and stays where it is adopted');

      // Nothing adopts it any more and it holds no category: the group goes.
      months.deleteGroup(db, car, dec);
      eq(db.prepare(`SELECT COUNT(*) n FROM budget_groups WHERE id = ?`).get(car).n, 0, 'a group no month adopts is deleted');

      // A line always shows: a month with a plan line in a group has adopted it,
      // even when the line's category moved there from another month.
      const jan = months.insertMonth(db, '2027-01');
      const travel = months.addGroupToMonth(db, jan, 'Travel');
      const janRent = months.addItemByName(db, { monthId: jan, groupId: bills, name: 'Rent' });
      eq(shape(months, db, jan), [['Bills', ['Rent']], ['Travel', []]], 'adding a line adopts its group');
      months.moveItem(db, janRent, travel, null, 'all');
      eq(shape(months, db, sep), [['Bills', []], ['Fun', []], ['Travel', ['Rent']]], 'a category moved elsewhere brings its group into every month it has a line in');
      eq(db.pragma('foreign_key_check'), [], 'no dangling references');

      // Deleting a month takes its adoptions with it.
      months.addGroupToMonth(db, dec, 'Fun');
      months.deleteMonth(db, dec);
      eq(db.prepare(`SELECT COUNT(*) n FROM budget_month_groups WHERE budget_month_id = ?`).get(dec).n, 0, 'a deleted month adopts nothing');
      db.close();
    }

    /* ---- each group keeps its column ---- */
    {
      const db = freshDb();
      const cols = (mid) => months.getMonthTree(db, mid).groups.map((g) => [g.name, g.column]);
      const sep = months.insertMonth(db, '2026-09');
      const bills = months.addGroupToMonth(db, sep, 'Bills');
      const fun = months.addGroupToMonth(db, sep, 'Fun');
      const car = months.addGroupToMonth(db, sep, 'Car');
      const pets = months.addGroupToMonth(db, sep, 'Pets');
      eq(cols(sep), [['Bills', 0], ['Fun', 1], ['Car', 0], ['Pets', 1]], 'a new group goes to the end of the shorter column, left on a tie');

      // Adopting never moves a card: an existing group keeps its column, and a
      // brand-new one takes the shorter column of the month it is made in.
      const oct = months.insertMonth(db, '2026-10');
      months.addGroupToMonth(db, oct, 'fun');
      eq(cols(oct), [['Fun', 1]], 'an existing group keeps its column when a month adopts it');
      months.addGroupToMonth(db, oct, 'Travel');
      eq(cols(oct), [['Fun', 1], ['Travel', 0]], "a new group takes the shorter column in its month");
      months.addItemByName(db, { monthId: oct, groupId: pets, name: 'Vet' });
      eq(cols(oct), [['Fun', 1], ['Pets', 1], ['Travel', 0]], 'a line adopting its group keeps that column');
      eq(cols(sep), [['Bills', 0], ['Fun', 1], ['Car', 0], ['Pets', 1]], 'adding groups elsewhere moves no card here');
      const nov = months.copyMonth(db, sep, '2026-11', { copyIncome: false });
      eq(cols(nov), cols(sep), 'a copied month lays its cards out as the source does');

      // A swap trades both the place and the column.
      months.swapGroups(db, bills, fun);
      eq(cols(sep), [['Fun', 0], ['Bills', 1], ['Car', 0], ['Pets', 1]], 'a swap trades order and column');

      // A move puts a group into a column, before a card or at its end.
      months.moveGroupTo(db, pets, 0, car);
      eq(cols(sep), [['Fun', 0], ['Bills', 1], ['Pets', 0], ['Car', 0]], 'a move lands before the card it names');
      months.moveGroupTo(db, bills, 0, null);
      eq(cols(sep), [['Fun', 0], ['Pets', 0], ['Car', 0], ['Bills', 0]], 'with no card named it goes to the end of the column');
      months.moveGroupTo(db, car, 1, null);
      eq(cols(sep), [['Fun', 0], ['Pets', 0], ['Bills', 0], ['Car', 1]], 'into an empty column');
      months.moveGroupTo(db, bills, 1, car);
      eq(cols(sep), [['Fun', 0], ['Pets', 0], ['Bills', 1], ['Car', 1]], 'and across, before a card there');
      const before = cols(sep);
      months.moveGroupTo(db, 999999, 0, null);
      months.moveGroupTo(db, bills, 0, bills);
      months.moveGroupTo(db, bills, 0, 999999);
      months.moveGroupTo(db, bills, 0, car); // Car is in the right column
      months.moveGroupTo(db, bills, 2, null);
      eq(cols(sep), before, 'a missing group, itself, a card in the other column or no such column changes nothing');

      // Up and down stay inside the column.
      months.reorderGroups(db, car, bills, false);
      eq(cols(sep), [['Fun', 0], ['Pets', 0], ['Car', 1], ['Bills', 1]], 'a reorder keeps the column');
      eq(db.pragma('foreign_key_check'), [], 'no dangling references');
      db.close();
    }

    /* ---- groups: shared by every month, deleted from one ---- */
    {
      const db = freshDb();
      const sep = months.insertMonth(db, '2026-09');
      const oct = months.insertMonth(db, '2026-10');
      const bills = months.insertGroup(db, { name: 'Bills', kind: 'spend', sort_order: 0, collapsed: 0 });
      const fresh = months.insertGroup(db, { name: 'New', kind: 'spend', sort_order: 1, collapsed: 0 });
      months.addItemByName(db, { monthId: sep, groupId: bills, name: 'Rent' });
      months.addItemByName(db, { monthId: sep, groupId: bills, name: 'Power' });
      months.addItemByName(db, { monthId: oct, groupId: bills, name: 'Rent' });

      // A group shows only in the months that adopted it.
      eq(shape(months, db, oct), [['Bills', ['Rent']]], 'a group no month adopted shows nowhere');
      months.adoptGroup(db, sep, fresh);
      eq(shape(months, db, sep), [['Bills', ['Rent', 'Power']], ['New', []]], 'adopted by September, it shows there, empty');
      months.addItemByName(db, { monthId: oct, groupId: fresh, name: 'Thing' });
      eq(shape(months, db, oct), [['Bills', ['Rent']], ['New', ['Thing']]], 'a line in it adopts it into October');
      eq(shape(months, db, sep), [['Bills', ['Rent', 'Power']], ['New', []]], 'and September still shows it empty');

      // Rename, kind and collapse are the group's, so every month sees them.
      months.updateGroup(db, bills, { name: 'House', kind: 'debt', collapsed: 1 });
      const sepGroup = months.getMonthTree(db, sep).groups[0];
      eq([sepGroup.name, sepGroup.kind, sepGroup.collapsed], ['House', 'debt', true], 'group edits are global');

      // Deleting from October un-adopts it there and takes October's lines;
      // September keeps its own, and the group is not archived.
      months.deleteGroup(db, bills, oct);
      eq(shape(months, db, oct), [['New', ['Thing']]], 'gone from October');
      eq(shape(months, db, sep), [['House', ['Rent', 'Power']], ['New', []]], 'September untouched');
      eq(db.prepare(`SELECT archived FROM budget_groups WHERE id = ?`).get(bills), { archived: 0 }, 'still adopted in September, the group is left as it was');
      const nov = months.insertMonth(db, '2026-11');
      eq(shape(months, db, nov), [], 'and a new month adopts nothing');

      // Dropped by the last month that adopted it, nothing refers to it: gone.
      months.deleteGroup(db, bills, sep);
      eq(db.prepare(`SELECT COUNT(*) n FROM budget_groups WHERE id = ?`).get(bills).n, 0, 'unused group deleted');
      eq(db.prepare(`SELECT COUNT(*) n FROM categories`).get().n, 1, 'and its categories with it');
      eq(shape(months, db, sep), [['New', []]], 'September has only the other group');

      // An empty group dropped by the only month that had it is simply gone.
      const empty = months.addGroupToMonth(db, sep, 'Empty');
      months.deleteGroup(db, empty, sep);
      eq(db.prepare(`SELECT COUNT(*) n FROM budget_groups WHERE id = ?`).get(empty).n, 0, 'empty group deleted');
      eq(db.pragma('foreign_key_check'), [], 'no dangling references');
      db.close();
    }

    /* ---- adding a group by name reuses the one already there ---- */
    {
      const db = freshDb();
      const sep = months.insertMonth(db, '2026-09');
      const oct = months.insertMonth(db, '2026-10');
      const bills = months.addGroupToMonth(db, sep, 'Bills');
      eq(shape(months, db, sep), [['Bills', []]], 'a new name makes a new group');
      eq(months.addGroupByName(db, '  bills '), bills, 'the same name, however typed, is the same group');
      eq(db.prepare(`SELECT COUNT(*) n FROM budget_groups`).get().n, 1, 'so no second one is made');

      // Dropped by October while September still has it. Adding it again by
      // name brings it back rather than starting a namesake.
      months.addItemByName(db, { monthId: sep, groupId: bills, name: 'Rent' });
      months.addItemByName(db, { monthId: oct, groupId: bills, name: 'Rent' });
      months.deleteGroup(db, bills, oct);
      eq(shape(months, db, oct), [], 'gone from October');
      eq(months.addGroupToMonth(db, oct, 'BILLS'), bills, 're-adding finds the same group');
      eq(shape(months, db, oct), [['Bills', []]], 'and October adopts it again, without its old lines');
      const fun = months.addGroupByName(db, 'Fun');
      eq(fun !== bills, true, 'another name is another group');

      // Renaming onto a name another group has would make two of one group.
      throws(() => months.updateGroup(db, fun, { name: ' bills ' }), 'already a group called "Bills"', 'group rename clash refused');
      eq(months.getGroupById(db, fun).name, 'Fun', 'the refused rename changed nothing');
      months.updateGroup(db, fun, { name: 'FUN', collapsed: 1 });
      eq(months.getGroupById(db, fun).name, 'FUN', 'recasing its own name is allowed');
      months.updateGroup(db, bills, { collapsed: 1 });
      eq(months.getGroupById(db, bills).collapsed, true, 'an edit without a name is not checked');
      db.close();
    }

    /* ---- a pick from the reusable list brings its group into the month ---- */
    {
      const db = freshDb();
      const sep = months.insertMonth(db, '2026-09');
      const oct = months.insertMonth(db, '2026-10');
      const car = months.addGroupByName(db, 'Car');
      const sepIns = months.addItemByName(db, { monthId: sep, groupId: car, name: 'Insurance' });
      months.addItemByName(db, { monthId: sep, groupId: car, name: 'Fuel' });
      months.addItemByName(db, { monthId: oct, groupId: car, name: 'Insurance' });

      months.deleteGroup(db, car, oct);
      eq(shape(months, db, oct), [], 'dropped by October');
      months.addItemForCategory(db, { monthId: oct, categoryId: months.getItemById(db, sepIns).category_id });
      eq(shape(months, db, oct), [['Car', ['Insurance']]], 'picking one of its categories adopts the group again');
      const nov = months.insertMonth(db, '2026-11');
      eq(shape(months, db, nov), [], 'and no other month');
      db.close();
    }

    /* ---- archiving: hidden from new months, kept in history ---- */
    {
      const db = freshDb();
      const sep = months.insertMonth(db, '2026-09');
      const bills = months.insertGroup(db, { name: 'Bills', kind: 'spend', sort_order: 0, collapsed: 0 });
      months.addItemByName(db, { monthId: sep, groupId: bills, name: 'Rent', planned_cents: 100000 });
      const tv = months.addItemByName(db, { monthId: sep, groupId: bills, name: 'TV licence', planned_cents: 1500 });
      const tvCat = months.getItemById(db, tv).category_id;

      categories.setCategoryArchived(db, tvCat, true);
      eq(shape(months, db, sep), [['Bills', ['Rent', 'TV licence']]], 'an archived category stays in its months');

      const oct = months.copyMonth(db, sep, '2026-10', { copyIncome: false });
      eq(shape(months, db, oct), [['Bills', ['Rent']]], 'a copied month leaves archived categories out');

      const nov = months.insertMonth(db, '2026-11');
      eq(months.reusableItemCandidates(db, nov, '').map((c) => c.name), ['Rent'], 'and so does the reusable list');

      // Adding it again by name brings it back rather than making a second one.
      const again = months.addItemByName(db, { monthId: oct, groupId: bills, name: 'tv licence' });
      eq(months.getItemById(db, again).category_id, tvCat, 'the archived category is reused');
      eq(categories.getCategory(db, tvCat).archived, 0, 'and un-archived');

      categories.setCategoryArchived(db, tvCat, false);
      eq(categories.getCategory(db, tvCat).archived, 0, 'un-archiving an active category is a no-op');
      db.close();
    }

    /* ---- listCategories: what Settings needs to archive and merge ---- */
    {
      const db = freshDb();
      const sep = months.insertMonth(db, '2026-09');
      const oct = months.insertMonth(db, '2026-10');
      const save = months.insertGroup(db, { name: 'Savings', kind: 'savings', sort_order: 1, collapsed: 0 });
      const bills = months.insertGroup(db, { name: 'Bills', kind: 'spend', sort_order: 0, collapsed: 0 });
      const sepFood = months.addItemByName(db, { monthId: sep, groupId: bills, name: 'Food' });
      const octFood = months.addItemByName(db, { monthId: oct, groupId: bills, name: 'Food' });
      const rainy = months.addItemByName(db, { monthId: sep, groupId: save, name: 'Rainy day' });
      months.addItemByName(db, { monthId: oct, groupId: bills, name: 'Groceries' });
      for (const [line, day] of [[sepFood, '01'], [sepFood, '02'], [octFood, '03']]) {
        months.insertActualEntry(db, { budget_item_id: line, spent_on: `2026-09-${day}`, amount_cents: 100, name: null, note: null });
      }
      categories.setCategoryArchived(db, months.getItemById(db, rainy).category_id, true);

      eq(
        categories.listCategories(db).map((c) => [c.groupName, c.name, c.archived, c.lines, c.entries]),
        [
          ['Bills', 'Food', false, 2, 3],
          ['Bills', 'Groceries', false, 1, 0],
          ['Savings', 'Rainy day', true, 1, 0],
        ],
        'every category, by group order, with its archived flag and usage'
      );
      const food = categories.listCategories(db)[0];
      eq([food.groupId, food.id], [bills, months.getItemById(db, sepFood).category_id], 'ids to act on');
      db.close();
    }

    /* ---- mergeCategories: A's lines and entries fold into B ---- */
    {
      const db = freshDb();
      const sep = months.insertMonth(db, '2026-09');
      const oct = months.insertMonth(db, '2026-10');
      const nov = months.insertMonth(db, '2026-11');
      const bills = months.insertGroup(db, { name: 'Bills', kind: 'spend', sort_order: 0, collapsed: 0 });
      const home = months.insertGroup(db, { name: 'Home', kind: 'spend', sort_order: 1, collapsed: 0 });
      const entry = (line, day) =>
        months.insertActualEntry(db, { budget_item_id: line, spent_on: day, amount_cents: 1000, name: null, note: null });

      // A = Food under Home, B = Groceries under Bills. Both have October.
      const sepFood = months.addItemByName(db, { monthId: sep, groupId: home, name: 'Food', planned_cents: 10000 });
      const octFood = months.addItemByName(db, { monthId: oct, groupId: home, name: 'Food', planned_cents: 10000 });
      months.addItemByName(db, { monthId: oct, groupId: bills, name: 'Rent', planned_cents: 90000 });
      const octGroc = months.addItemByName(db, { monthId: oct, groupId: bills, name: 'Groceries', planned_cents: 20000 });
      months.addItemByName(db, { monthId: nov, groupId: bills, name: 'Groceries', planned_cents: 20000 });
      entry(sepFood, '2026-09-01');
      entry(sepFood, '2026-09-02');
      entry(octFood, '2026-10-03');
      entry(octGroc, '2026-10-04');
      const food = months.getItemById(db, sepFood).category_id;
      const groceries = months.getItemById(db, octGroc).category_id;
      const octBefore = months.monthTotals(db, oct);
      // A staged upload row categorised as A (no staging repository yet, so
      // written directly).
      const account = b('repositories', 'accounts.js').insertAccount(db, { name: 'Main', kind: 'main', owner_member_id: null, sort_order: 0, color: null });
      db.prepare(`INSERT INTO import_batches (id, budget_month_id) VALUES (1, ?)`).run(nov);
      db.prepare(`INSERT INTO import_files (id, batch_id, bank_account_id, filename, file_hash) VALUES (1, 1, ?, 'nov.csv', 'h')`).run(account);
      db.prepare(
        `INSERT INTO import_rows (id, file_id, row_index, raw, descriptor_raw, descriptor_clean, category_id) VALUES (1, 1, 0, '{}', 'SHOP', 'SHOP', ?)`
      ).run(food);

      throws(() => categories.mergeCategories(db, groceries, groceries), 'into itself', 'merge into itself refused');
      throws(() => categories.mergeCategories(db, food, groceries + 999), 'no longer', 'merge into a missing category refused');

      // The preview states the impact the confirmation names, and writes nothing.
      throws(() => categories.previewMerge(db, groceries, groceries), 'into itself', 'preview into itself refused');
      throws(() => categories.previewMerge(db, food, groceries + 999), 'no longer', 'preview of a missing category refused');
      eq(categories.previewMerge(db, food, groceries), { entries: 3, months: 2 }, 'preview counts A\'s entries and months');
      eq(shape(months, db, oct), [['Bills', ['Rent', 'Groceries']], ['Home', ['Food']]], 'the preview changed nothing');
      assert(categories.getCategory(db, food), 'A is still there after the preview');

      const impact = categories.mergeCategories(db, food, groceries);
      eq(impact, { entries: 3, months: 2 }, 'reports the entries and months it moved');

      // Home is left with no category, but the months that adopted it still
      // show it, empty, as after deleting its last item.
      eq(shape(months, db, sep), [['Bills', ['Groceries']], ['Home', []]], 'September\'s line now reads Groceries, in its group');
      eq(db.prepare(`SELECT COUNT(*) n FROM budget_groups WHERE id = ?`).get(home).n, 1, 'the emptied group stays while a month adopts it');
      eq(months.getItemById(db, sepFood).allocated, 100, 'a month only A had keeps its line and amount');
      eq(months.getItemById(db, sepFood).actuals.length, 2, 'and its entries');
      eq(shape(months, db, oct), [['Bills', ['Rent', 'Groceries']], ['Home', []]], 'October has one Groceries line');
      const octLine = months.getItemById(db, octGroc);
      eq(octLine.allocated, 300, 'the shared month sums the planned amounts');
      eq(octLine.actuals.length, 2, 'and holds both lines\' entries');
      eq(months.getItemById(db, octFood), undefined, 'A\'s line in the shared month is gone');
      eq(months.monthTotals(db, oct), octBefore, 'October\'s totals are unchanged');
      eq(categories.getCategory(db, food), undefined, 'A is deleted');
      eq(categories.listCategories(db).find((c) => c.id === groceries).entries, 4, 'B carries every entry');
      eq(db.prepare(`SELECT category_id FROM import_rows WHERE id = 1`).get().category_id, groceries, 'a staged upload row of A is now B\'s');
      eq(db.pragma('foreign_key_check'), [], 'no dangling references');
      db.close();
    }

    /* ---- accounts: per line, with the category remembering the last choice ---- */
    {
      const db = freshDb();
      const accounts = b('repositories', 'accounts.js');
      const main = accounts.insertAccount(db, { name: 'Main', kind: 'main', owner_member_id: null, sort_order: 0, color: null });
      const joint = accounts.insertAccount(db, { name: 'Joint', kind: 'joint', owner_member_id: null, sort_order: 1, color: null });
      const sep = months.insertMonth(db, '2026-09');
      const oct = months.insertMonth(db, '2026-10');
      const bills = months.insertGroup(db, { name: 'Bills', kind: 'spend', sort_order: 0, collapsed: 0 });
      const sepRent = months.addItemByName(db, { monthId: sep, groupId: bills, name: 'Rent', bank_account_id: main });

      months.updateItem(db, sepRent, { bank_account_id: joint });
      const octRent = months.addItemByName(db, { monthId: oct, groupId: bills, name: 'Rent' });
      eq(months.getItemById(db, octRent).account, joint, 'a new line starts on the account last chosen');
      months.updateItem(db, octRent, { bank_account_id: main });
      eq(months.getItemById(db, sepRent).account, joint, 'another month\'s line keeps its own account');

      accounts.deleteAccount(db, main);
      eq(months.getItemById(db, octRent).account, null, 'a deleted account is cleared from lines');
      const rentCat = months.getItemById(db, octRent).category_id;
      eq(categories.getCategory(db, rentCat).bank_account_id, null, 'and from category defaults');
      db.close();
    }

    /* ---- reusable picks and entry suggestions follow the category ---- */
    {
      const db = freshDb();
      const sep = months.insertMonth(db, '2026-09');
      const oct = months.insertMonth(db, '2026-10');
      const bills = months.insertGroup(db, { name: 'Bills', kind: 'spend', sort_order: 0, collapsed: 0 });
      const car = months.insertGroup(db, { name: 'Car', kind: 'spend', sort_order: 1, collapsed: 0 });
      const home = months.insertGroup(db, { name: 'Home', kind: 'spend', sort_order: 2, collapsed: 0 });
      const sepCarIns = months.addItemByName(db, { monthId: sep, groupId: car, name: 'Insurance', planned_cents: 4000 });
      months.addItemByName(db, { monthId: sep, groupId: home, name: 'Insurance', planned_cents: 2500 });
      months.addItemByName(db, { monthId: oct, groupId: bills, name: 'Rent' });
      months.insertActualEntry(db, { budget_item_id: sepCarIns, spent_on: '2026-09-09', amount_cents: 4000, name: 'Aviva', note: null });

      // Two categories that share a name are two candidates, each with its id.
      const cands = months.reusableItemCandidates(db, oct, 'insurance');
      eq(cands.map((c) => [c.name, c.groupName, c.allocated]), [['Insurance', 'Car', 40], ['Insurance', 'Home', 25]], 'one candidate per category');

      // Picking one adds a line for THAT category, in its own group.
      const picked = months.addItemForCategory(db, { monthId: oct, categoryId: cands[0].categoryId, planned_cents: 4000 });
      eq(shape(months, db, oct), [['Bills', ['Rent']], ['Car', ['Insurance']]], 'the pick lands in its own group, which October adopts');
      eq(months.reusableItemCandidates(db, oct, 'insurance').map((c) => c.groupName), ['Home'], 'and leaves the list');

      // An entry logged under a renamed category still finds its line.
      months.updateItem(db, picked, { name: 'Car insurance' });
      const sugg = months.actualEntrySuggestions(db, oct, 'aviva');
      eq(sugg.map((x) => [x.itemId, x.itemName, x.groupName]), [[picked, 'Car insurance', 'Car']], 'resolved by category, not by name');
      db.close();
    }

    await ipcChecks();

    console.log('CATEGORIES_OK');
  } catch (err) {
    console.error('CATEGORIES_FAIL', err && err.stack ? err.stack : err);
    code = 1;
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true });
    // app.exit, not process.exitCode + app.quit: quitting resets the code to 0,
    // which would let a failure here pass silently in the npm test chain.
    app.exit(code);
  }
});

/* ---- the category:* channels, against a real database under the sandbox ----
   Handlers are captured rather than registered, as in backup-electron.cjs. */
async function ipcChecks() {
  const months = b('repositories', 'months.js');
  const backups = b('repositories', 'backups.js');
  // Run as a script, the app path is tests/; the schema lives at the repo root.
  app.getAppPath = () => root;
  const mainDb = require(path.join(root, 'build', 'main', 'db.js'));
  const { backupsDir } = require(path.join(root, 'build', 'main', 'paths.js'));
  const handlers = new Map();
  ipcMain.handle = (channel, fn) => handlers.set(channel, fn);
  require(path.join(root, 'build', 'main', 'ipc', 'categories.js')).registerCategoryIpc();
  const call = (channel, payload) => {
    const fn = handlers.get(channel);
    if (!fn) throw new Error(`no handler for ${channel}`);
    return fn({}, payload);
  };

  const db = mainDb.initDb();
  const sep = months.insertMonth(db, '2026-09');
  const oct = months.insertMonth(db, '2026-10');
  const bills = months.insertGroup(db, { name: 'Bills', kind: 'spend', sort_order: 0, collapsed: 0 });
  const fun = months.insertGroup(db, { name: 'Fun', kind: 'spend', sort_order: 1, collapsed: 0 });
  const sepOut = months.addItemByName(db, { monthId: sep, groupId: fun, name: 'Going out' });
  months.addItemByName(db, { monthId: oct, groupId: fun, name: 'Going out' });
  const octGroc = months.addItemByName(db, { monthId: oct, groupId: bills, name: 'Groceries' });
  months.insertActualEntry(db, { budget_item_id: sepOut, spent_on: '2026-09-05', amount_cents: 900, name: null, note: null });
  const out = months.getItemById(db, sepOut).category_id;
  const groc = months.getItemById(db, octGroc).category_id;

  const list = await call('category:list');
  eq(list.data.map((c) => [c.groupName, c.name, c.lines, c.entries]), [['Bills', 'Groceries', 1, 0], ['Fun', 'Going out', 2, 1]], 'category:list');

  await call('category:setArchived', { id: groc, archived: true });
  eq((await call('category:list')).data[0].archived, true, 'category:setArchived archives');
  await call('category:setArchived', { id: groc, archived: false });
  eq((await call('category:list')).data[0].archived, false, 'and restores');

  eq((await call('category:previewMerge', { fromId: out, intoId: groc })).data, { entries: 1, months: 2 }, 'category:previewMerge');
  const self = await call('category:previewMerge', { fromId: out, intoId: out });
  assert(String(self.error).includes('into itself'), 'a refused preview comes back as an error envelope');

  // The merge backs up first, so the backup still holds A.
  const before = backups.listBackups(backupsDir()).length;
  const merged = await call('category:merge', { fromId: out, intoId: groc });
  eq([merged.data.entries, merged.data.months], [1, 2], 'category:merge reports what it moved');
  const taken = backups.listBackups(backupsDir());
  eq(taken.length, before + 1, 'the merge took a backup');
  eq(merged.data.backup, taken[0].fileName, 'and names it');
  const Database = require('better-sqlite3');
  const snap = new Database(taken[0].path, { readonly: true });
  eq(snap.prepare(`SELECT COUNT(*) AS n FROM categories WHERE id = ?`).get(out).n, 1, 'the backup is from before the merge');
  snap.close();
  eq((await call('category:list')).data.map((c) => c.name), ['Groceries'], 'A is gone after the merge');

  // item:update and item:move take a scope: 'fromMonth' splits, 'all' (the
  // default) changes every month.
  require(path.join(root, 'build', 'main', 'ipc', 'items.js')).registerItemIpc();
  const nov = months.insertMonth(db, '2026-11');
  const sepGroc = sepOut; // merged into Groceries above
  const novGroc = months.addItemByName(db, { monthId: nov, groupId: bills, name: 'Groceries' });
  const split = await call('item:update', { id: novGroc, patch: { name: 'Food shop', scope: 'fromMonth' } });
  eq(split, { data: { ok: true } }, 'item:update with a scope succeeds');
  eq([months.getItemById(db, sepGroc).name, months.getItemById(db, octGroc).name, months.getItemById(db, novGroc).name],
    ['Groceries', 'Groceries', 'Food shop'], 'item:update fromMonth renames November only');
  await call('item:update', { id: octGroc, patch: { name: 'Shopping' } });
  eq([months.getItemById(db, sepGroc).name, months.getItemById(db, novGroc).name], ['Shopping', 'Food shop'],
    'item:update without a scope renames every month of that category');
  const home = months.insertGroup(db, { name: 'Home', kind: 'spend', sort_order: 2, collapsed: 0 });
  await call('item:move', { id: octGroc, toGroupId: home, targetId: null, scope: 'fromMonth' });
  eq([shape(months, db, sep)[0], shape(months, db, oct).find((g) => g[0] === 'Home')],
    [['Bills', ['Shopping']], ['Home', ['Shopping']]], 'item:move fromMonth leaves September in Bills');
  mainDb.closeDb();
}
