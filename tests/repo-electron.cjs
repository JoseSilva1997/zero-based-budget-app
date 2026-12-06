/* ============================================================
   Repository / SQL-aggregate test for Model B. Builds an in-memory DB from
   the committed schema + triggers (then runs migrations to mirror a real DB),
   exercises the granular write helpers, and asserts the SQL-computed
   aggregates - the highest-value target, since "actual" is now SUMmed from
   budget_item_actual_entries (there is no actual_cents).

   Requires a prior `npm run build` (loads build/database/**).
   Run with (ELECTRON_RUN_AS_NODE must be unset so require('electron').app works):
     Remove-Item Env:ELECTRON_RUN_AS_NODE; npx electron tests/repo-electron.cjs
   ============================================================ */
const { app } = require('electron');
const fs = require('fs');
const path = require('path');

app.disableHardwareAcceleration();

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
function eq(a, b, msg) {
  if (a !== b) throw new Error(`${msg}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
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

app.whenReady().then(() => {
  let code = 0;
  try {
    const Database = require('better-sqlite3');
    const b = (...p) => require(path.join(__dirname, '..', 'build', 'database', ...p));
    const { runMigrations } = b('migrations.js');
    const months = b('repositories', 'months.js');
    const accounts = b('repositories', 'accounts.js');
    const members = b('repositories', 'members.js');
    const meta = b('repositories', 'meta.js');

    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    db.exec(fs.readFileSync(path.join(__dirname, '..', 'database', 'schema.sql'), 'utf8'));
    db.exec(fs.readFileSync(path.join(__dirname, '..', 'database', 'triggers.sql'), 'utf8'));
    db.pragma('user_version = 1');
    runMigrations(db);

    /* ---- seed members + accounts ---- */
    const alex = members.insertMember(db, { name: 'Alex', sort_order: 0, color: '#abc' });
    const main = accounts.insertAccount(db, {
      name: 'Main', kind: 'main', owner_member_id: alex, sort_order: 0, color: '#def',
    });
    const wallet = accounts.insertAccount(db, {
      name: 'Wallet', kind: 'wallet', owner_member_id: null, sort_order: 1, color: '#fed',
    });

    /* ---- seed a month with income, two groups, items, actual entries ---- */
    const mid = months.insertMonth(db, '2026-06');
    months.insertIncome(db, {
      budget_month_id: mid, household_member_id: alex, label: 'Salary', amount_cents: 300000, sort_order: 0,
    });

    const gSpend = months.insertGroup(db, { name: 'Bills', kind: 'spend', sort_order: 0, collapsed: 0 });
    const gSave = months.insertGroup(db, { name: 'Savings', kind: 'savings', sort_order: 1, collapsed: 0 });

    // Rent: planned 100000, actual 90000 (under) on Main.
    const rent = months.addItemByName(db, { monthId: mid, groupId: gSpend, name: 'Rent', planned_cents: 100000, bank_account_id: main });
    months.insertActualEntry(db, { budget_item_id: rent, spent_on: '2026-06-01', amount_cents: 50000, name: null, note: null });
    months.insertActualEntry(db, { budget_item_id: rent, spent_on: '2026-06-02', amount_cents: 40000, name: 'part 2', note: 'landlord asked to split it' });

    // Food: planned 20000, actual 25000 (OVER) on Wallet.
    const food = months.addItemByName(db, { monthId: mid, groupId: gSpend, name: 'Food', planned_cents: 20000, bank_account_id: wallet });
    months.insertActualEntry(db, { budget_item_id: food, spent_on: '2026-06-05', amount_cents: 25000, name: null, note: null });

    // Emergency (savings): planned 50000, no actuals, unassigned account.
    const emerg = months.addItemByName(db, { monthId: mid, groupId: gSave, name: 'Emergency', planned_cents: 50000, bank_account_id: null });

    /* ---- monthTotals: actual == summed entries ---- */
    const totals = months.monthTotals(db, mid);
    eq(totals.income, 3000, 'totals.income');
    eq(totals.allocated, 1700, 'totals.allocated'); // 1000 + 200 + 500
    eq(totals.actual, 1150, 'totals.actual'); // 900 (rent) + 250 (food) summed from entries
    eq(totals.savings, 500, 'totals.savings');
    eq(totals.unallocated, 1300, 'totals.unallocated'); // 3000 - 1700

    /* ---- fundingPlan: per-account actual == summed entries + unassigned ---- */
    const plan = months.fundingPlan(db, mid);
    const byName = {};
    plan.forEach((r) => { byName[r.account ? r.account.name : '(unassigned)'] = r; });
    eq(byName['Main'].allocated, 1000, 'plan Main allocated');
    eq(byName['Main'].actual, 900, 'plan Main actual');
    eq(byName['Main'].count, 1, 'plan Main count');
    eq(byName['Wallet'].actual, 250, 'plan Wallet actual');
    eq(byName['(unassigned)'].allocated, 500, 'plan unassigned allocated');
    eq(byName['(unassigned)'].count, 1, 'plan unassigned count');
    assert(plan[plan.length - 1].account === null, 'unassigned bucket is last');

    /* ---- overBudgetItems: only Food (actual 250 > planned 200) ---- */
    const over = months.overBudgetItems(db, mid);
    eq(over.length, 1, 'overBudget count');
    eq(over[0].item, 'Food', 'overBudget item');
    eq(over[0].over, 50, 'overBudget over amount');

    /* ---- getMonthTree shape + dollars/date conversion ---- */
    const tree = months.getMonthTree(db, mid);
    eq(tree.month, '2026-06', 'tree month');
    eq(tree.groups.length, 2, 'tree groups');
    const rentRead = tree.groups[0].items[0];
    eq(rentRead.allocated, 1000, 'tree rent allocated');
    eq(rentRead.actuals.length, 2, 'tree rent actuals');
    eq(rentRead.actuals[0].date, '6/01', 'tree actual M/DD date');
    // name and note are separate fields; both read back as '' when unset.
    eq(rentRead.actuals[0].name, '', 'tree actual empty name');
    eq(rentRead.actuals[0].note, '', 'tree actual empty note');
    eq(rentRead.actuals[1].name, 'part 2', 'tree actual name');
    eq(rentRead.actuals[1].note, 'landlord asked to split it', 'tree actual note');
    assert(tree.groups[1].isSavings === true, 'savings group flagged');

    /* ---- copyMonth: clones plan, NOT actuals; income only when asked ---- */
    const julId = months.copyMonth(db, mid, '2026-07', { copyIncome: false });
    const jul = months.getMonthTree(db, julId);
    eq(jul.incomes.length, 0, 'copy without income');
    eq(jul.groups.length, 2, 'copy groups');
    const julRent = jul.groups[0].items[0];
    eq(julRent.allocated, 1000, 'copy item plan preserved');
    eq(julRent.actuals.length, 0, 'copy drops actuals');
    eq(months.monthTotals(db, julId).actual, 0, 'copied month has zero actual');

    const augId = months.copyMonth(db, mid, '2026-08', { copyIncome: true });
    eq(months.getMonthTree(db, augId).incomes.length, 1, 'copy with income');

    /* ---- reorderItems rewrites sort_order ---- */
    months.reorderItems(db, gSpend, food, rent); // move Food before Rent
    const reordered = months.getMonthTree(db, mid).groups[0].items.map((i) => i.name);
    eq(JSON.stringify(reordered), JSON.stringify(['Food', 'Rent']), 'items reordered');

    /* ---- reorderGroups rewrites sort_order ---- */
    months.reorderGroups(db, gSave, gSpend, false); // move Savings before Bills
    const groupOrder = months.getMonthTree(db, mid).groups.map((g) => g.name);
    eq(JSON.stringify(groupOrder), JSON.stringify(['Savings', 'Bills']), 'groups reordered');
    months.swapGroups(db, gSave, gSpend);
    eq(JSON.stringify(months.getMonthTree(db, mid).groups.map((g) => g.name)), JSON.stringify(['Bills', 'Savings']), 'two groups swap places');
    months.swapGroups(db, gSave, gSave); // onto itself: nothing
    months.swapGroups(db, gSave, 999999); // a group that is not there: nothing
    eq(JSON.stringify(months.getMonthTree(db, mid).groups.map((g) => g.name)), JSON.stringify(['Bills', 'Savings']), 'a swap with itself or a missing group changes nothing');
    months.swapGroups(db, gSpend, gSave);
    eq(JSON.stringify(months.getMonthTree(db, mid).groups.map((g) => g.name)), JSON.stringify(['Savings', 'Bills']), 'swapping again puts them back');

    /* ---- the month's counting period: defaults, picked dates, refusals ---- */
    const defaultPeriod = months.getMonthTree(db, mid).period;
    eq(/^\d{4}-\d{2}-\d{2}$/.test(defaultPeriod.from) && /^\d{4}-\d{2}-\d{2}$/.test(defaultPeriod.to) && defaultPeriod.from <= defaultPeriod.to, true, 'a month has a default period');
    months.setMonthPeriod(db, mid, { to: defaultPeriod.from });
    eq(JSON.stringify(months.getMonthTree(db, mid).period), JSON.stringify({ from: defaultPeriod.from, to: defaultPeriod.from }), 'a picked end is kept');
    let refused = '';
    try { months.setMonthPeriod(db, mid, { from: '9999-12-31' }); } catch (e) { refused = e.message; }
    eq(/can't end before it starts/.test(refused), true, 'a start after the end is refused');
    eq(JSON.stringify(months.getMonthTree(db, mid).period), JSON.stringify({ from: defaultPeriod.from, to: defaultPeriod.from }), 'a refused period changes nothing');
    months.setMonthPeriod(db, mid, { to: null });
    eq(JSON.stringify(months.getMonthTree(db, mid).period), JSON.stringify(defaultPeriod), 'null goes back to the default');

    /* ---- granular updates ---- */
    months.updateItem(db, rent, { planned_cents: 110000 });
    eq(months.getItemById(db, rent).allocated, 1100, 'updateItem planned');
    months.updateActual(db, rent, {}); // no-op patch is safe
    const entryId = rentRead.actuals[1].id;
    months.updateActual(db, entryId, { name: 'Rent part 2', note: null });
    const patchedEntry = months.getActualById(db, entryId);
    eq(patchedEntry.name, 'Rent part 2', 'updateActual name');
    eq(patchedEntry.note, '', 'updateActual clears note');

    /* ---- account delete nulls item refs, then succeeds ---- */
    accounts.deleteAccount(db, wallet);
    const foodRead = months.getItemById(db, food);
    eq(foodRead.account, null, 'deleted account ref nulled on item');
    const acctsLeft = accounts.listAccounts(db).map((a) => a.name);
    assert(!acctsLeft.includes('Wallet'), 'account deleted');
    // Item still works in aggregates after its account was removed.
    eq(months.fundingPlan(db, mid).find((r) => r.account === null) != null, true, 'unassigned bucket present after delete');

    /* ---- trendSeries: per-month points ---- */
    const series = months.trendSeries(db);
    eq(series.length, 3, 'trend months'); // 2026-06, 07, 08
    const jun = series.find((s) => s.month === '2026-06');
    eq(jun.income, 3000, 'trend jun income');
    eq(jun.actual, 1150, 'trend jun actual');
    eq(jun.byGroup['Bills'], 1150, 'trend byGroup Bills actual'); // 900 rent + 250 food
    eq(jun.byGroup['Savings'], 0, 'trend byGroup Savings actual (no entries)');
    eq(jun.savingsByCat['Emergency'], 500, 'trend savingsByCat');
    // over[] carries the offending item; overCount mirrors its length.
    eq(jun.overCount, jun.over.length, 'trend overCount matches over[]');
    eq(jun.over[0].item, 'Food', 'trend over[] item');
    // byDay: Food's 250 was spent on the 5th; Rent's 900 split across the 1st/2nd.
    eq(jun.byDay.length, 32, 'trend byDay length');
    eq(jun.byDay[5], 250, 'trend byDay day-5 (Food)');
    eq(jun.byDay[1], 500, 'trend byDay day-1 (Rent part 1)');
    eq(jun.byDay[2], 400, 'trend byDay day-2 (Rent part 2)');

    /* ---- reusableItemCandidates: items from other months not in target ---- */
    // August has Rent/Food/Emergency copied; June is the same names -> none new.
    const cands = months.reusableItemCandidates(db, mid, '');
    cands.forEach((c) => assert(['Rent', 'Food', 'Emergency'].includes(c.name), 'candidate name'));
    // Add a unique item to July, then it should surface for June.
    const julBills = months.getMonthTree(db, julId).groups.find((g) => g.name === 'Bills').id;
    months.addItemByName(db, { monthId: julId, groupId: julBills, name: 'Holiday Fund', planned_cents: 1000, bank_account_id: null });
    const cands2 = months.reusableItemCandidates(db, mid, 'holiday');
    eq(cands2.length, 1, 'reusable filtered count');
    eq(cands2[0].name, 'Holiday Fund', 'reusable filtered name');

    /* ---- actualEntrySuggestions: past entry names, resolved to this month --- */
    // June's own 'Rent part 2' resolves to June's Rent item.
    const sugg = months.actualEntrySuggestions(db, mid, 'rent');
    eq(sugg.length, 1, 'suggestion filtered count');
    eq(sugg[0].name, 'Rent part 2', 'suggestion name');
    eq(sugg[0].itemId, rent, 'suggestion resolves to this month\'s item');
    eq(sugg[0].itemName, 'Rent', 'suggestion item name');
    eq(sugg[0].amount, 400, 'suggestion last amount');
    // Logged against an item July has but June does not: no home here, so the
    // renderer has to ask which item it belongs to.
    const julHoliday = months.getMonthTree(db, julId).groups.find((g) => g.name === 'Bills').items.find((i) => i.name === 'Holiday Fund').id;
    months.insertActualEntry(db, { budget_item_id: julHoliday, spent_on: '2026-07-04', amount_cents: 2500, name: 'Flights', note: null });
    const orphan = months.actualEntrySuggestions(db, mid, 'flights');
    eq(orphan.length, 1, 'orphan suggestion count');
    eq(orphan[0].itemId, null, 'orphan suggestion is unresolved');
    eq(orphan[0].itemName, 'Holiday Fund', 'orphan suggestion names its old item');
    // Repeats of the same name+item collapse to one row and count their uses.
    months.insertActualEntry(db, { budget_item_id: julHoliday, spent_on: '2026-07-06', amount_cents: 900, name: 'flights', note: null });
    const repeat = months.actualEntrySuggestions(db, mid, 'flights');
    eq(repeat.length, 1, 'repeated name deduped');
    eq(repeat[0].uses, 2, 'repeated name use count');
    eq(repeat[0].amount, 9, 'deduped row keeps the most recent amount');
    // Entries with no name are not suggestions (Food's entry has none).
    assert(
      months.actualEntrySuggestions(db, mid, '').every((s) => s.name.trim() !== ''),
      'unnamed entries excluded'
    );

    /* ---- deleteMonth: an empty month only, pointer left somewhere real ---- */
    // July carries a copied plan; the cascade would take it and its entries.
    throws(() => months.deleteMonth(db, julId), "can't be deleted", 'month with groups refused');

    const sepId = months.insertMonth(db, '2026-09');
    const sepIncome = months.insertIncome(db, {
      budget_month_id: sepId, household_member_id: alex, label: 'Salary', amount_cents: 100000, sort_order: 0,
    });
    throws(() => months.deleteMonth(db, sepId), "can't be deleted", 'month with income refused');
    assert(months.getMonthTree(db, sepId) != null, 'refused month still there');

    // Emptied out and active, it goes, and the pointer steps to the nearest
    // earlier month instead of dangling at a key that no longer exists.
    months.removeIncome(db, sepIncome);
    months.setActiveMonth(db, '2026-09');
    eq(months.deleteMonth(db, sepId), '2026-08', 'active month steps back on delete');
    eq(meta.getMeta(db, 'activeMonth'), '2026-08', 'active month persisted');
    eq(months.getMonthTree(db, sepId), null, 'empty month deleted');
    eq(months.listMonths(db).length, 3, 'other months untouched');

    // Deleting a month the user is not sitting on leaves the pointer alone.
    const octId = months.insertMonth(db, '2026-10');
    eq(months.deleteMonth(db, octId), '2026-08', 'inactive delete keeps the pointer');
    eq(meta.getMeta(db, 'activeMonth'), '2026-08', 'pointer untouched');

    /* ---- moveItem: an item changes group, keeping its spending ---- */
    // Its own month, so the aggregate assertions further up are not disturbed.
    const movId = months.insertMonth(db, '2026-11');
    const gA = months.insertGroup(db, { name: 'A', kind: 'spend', sort_order: 0, collapsed: 0 });
    const gB = months.insertGroup(db, { name: 'B', kind: 'spend', sort_order: 1, collapsed: 0 });
    const a1 = months.addItemByName(db, { monthId: movId, groupId: gA, name: 'A1', planned_cents: 100, bank_account_id: null });
    const a2 = months.addItemByName(db, { monthId: movId, groupId: gA, name: 'A2', planned_cents: 200, bank_account_id: null });
    const a3 = months.addItemByName(db, { monthId: movId, groupId: gA, name: 'A3', planned_cents: 300, bank_account_id: null });
    const b1 = months.addItemByName(db, { monthId: movId, groupId: gB, name: 'B1', planned_cents: 400, bank_account_id: null });
    const b2 = months.addItemByName(db, { monthId: movId, groupId: gB, name: 'B2', planned_cents: 500, bank_account_id: null });
    months.insertActualEntry(db, { budget_item_id: a2, spent_on: '2026-11-03', amount_cents: 1500, name: 'kept', note: null });

    const namesIn = (gid) => months.listItems(db, movId, gid).map((i) => i.name);
    const ordersIn = (gid) => months.listItems(db, movId, gid).map((i) => i.sort_order);

    // Positional: A2 lands immediately BEFORE B2, which is what the drop-line
    // on the target row's top border promises.
    months.moveItem(db, a2, gB, b2);
    eq(JSON.stringify(namesIn(gB)), JSON.stringify(['B1', 'A2', 'B2']), 'move lands before target');
    eq(JSON.stringify(namesIn(gA)), JSON.stringify(['A1', 'A3']), 'moved item left its group');
    // The source is compacted, so a later insert cannot collide with a stale gap.
    eq(JSON.stringify(ordersIn(gA)), JSON.stringify([0, 1]), 'source sort_order compacted');
    eq(JSON.stringify(ordersIn(gB)), JSON.stringify([0, 1, 2]), 'destination sort_order dense');
    // The spending travels with the item: entries hang off budget_item_id.
    const movedRead = months.getItemById(db, a2);
    eq(movedRead.actuals.length, 1, 'moved item keeps its entries');
    eq(movedRead.actuals[0].name, 'kept', 'moved entry intact');

    // A null target appends.
    months.moveItem(db, a1, gB, null);
    eq(JSON.stringify(namesIn(gB)), JSON.stringify(['B1', 'A2', 'B2', 'A1']), 'null target appends');

    // Same group with no target changes nothing; same group WITH a target is a
    // reorder, and keeps reorderItems' own direction rules rather than a second
    // copy of them.
    months.moveItem(db, b1, gB, null);
    eq(JSON.stringify(namesIn(gB)), JSON.stringify(['B1', 'A2', 'B2', 'A1']), 'same-group null target is a no-op');
    months.moveItem(db, a1, gB, b1);
    eq(JSON.stringify(namesIn(gB)), JSON.stringify(['A1', 'B1', 'A2', 'B2']), 'same-group move reorders');

    // A destination that is gone is refused; an item that is gone is not. A drop
    // can land after its own row was deleted in another window, and that is not
    // worth an error toast.
    throws(() => months.moveItem(db, a3, gB + 9999, null), 'no longer in your budget', 'unknown destination refused');
    months.moveItem(db, a3 + 9999, gB, null);
    eq(JSON.stringify(namesIn(gB)), JSON.stringify(['A1', 'B1', 'A2', 'B2']), 'unknown item is a no-op');

    // A targetId that exists but sits in a DIFFERENT group from the one being
    // moved into (deleted from the destination, or moved again, mid-drag) is
    // the case the "falls back to the end" comment at months.ts:297-300 is
    // actually about, not just an outright-unknown id. A4 stays behind in A,
    // so its id is real but absent from destIds when A3 moves into B.
    const a4 = months.addItemByName(db, { monthId: movId, groupId: gA, name: 'A4', planned_cents: 350, bank_account_id: null });
    months.moveItem(db, a3, gB, a4);
    eq(JSON.stringify(namesIn(gB)), JSON.stringify(['A1', 'B1', 'A2', 'B2', 'A3']), 'target outside destination group falls back to append');
    eq(JSON.stringify(namesIn(gA)), JSON.stringify(['A4']), 'moved item left source; unrelated target item untouched');

    /* ---- referential integrity clean throughout ---- */
    const violations = db.pragma('foreign_key_check');
    assert(violations.length === 0, `foreign-key violations: ${JSON.stringify(violations)}`);

    /* ---- the last month standing is never deletable ---- */
    // Runs after the integrity check because it clears the fixture: an app with
    // no months at all has nowhere to put the user.
    months.deleteAllMonths(db);
    const soloId = months.insertMonth(db, '2027-01');
    throws(() => months.deleteMonth(db, soloId), 'only month', 'last month refused');
    eq(months.listMonths(db).length, 1, 'last month survived');
    throws(() => months.deleteMonth(db, soloId + 999), 'nothing to delete', 'unknown month refused');

    console.log('REPO_OK aggregates+writes verified, months=' + series.length);
    db.close();
  } catch (err) {
    console.error('REPO_FAIL', err && err.stack ? err.stack : err);
    code = 1;
  } finally {
    // app.exit, not process.exitCode + app.quit: quitting resets the code to 0,
    // which would let a failure here pass silently in the npm test chain.
    app.exit(code);
  }
});
