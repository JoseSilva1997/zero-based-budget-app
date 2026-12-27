/* The browser preview's budget: three months ending in the current one, for
   an invented household. Written through the app's own repositories so it
   obeys the same rules as real data. It covers the states worth designing
   against: lines under, on, and over plan, a line with no account, a long
   name, an unspent group, savings, and money left to allocate. The current
   month also has two statements waiting in Upload transactions.

   This repo is public: every name, merchant and amount here is made up. */
const path = require('path');

const MEMBERS = [['Alex', '#2fbf87'], ['Sam', '#fb5e7e']];
const ACCOUNTS = [
  // name, kind, owner (index into MEMBERS, null for joint), colour
  ['Main', 'main', 0, '#5b8def'],
  ['Everyday', 'wallet', null, '#e0b84a'],
  ['Rainy Day', 'savings', 1, '#9b7be8'],
];

/* [group, kind, column, [[item, planned, account index or null, entries]]]
   An entry is [day, amount, name]. Amounts are whole pounds or pence as
   decimals; they are turned into pence below. */
const GROUPS = [
  ['Home', 'spend', 0, [
    ['Rent', 1150, 0, [[1, 1150, null]]],
    ['Energy', 140, 0, [[3, 126.4, 'Brightwick Energy']]],
    ['Water', 38, 0, [[5, 38, null]]],
    ['Broadband and mobile phones for the household', 62, 0, [[6, 62, 'Lanternet']]],
  ]],
  ['Food', 'spend', 1, [
    ['Groceries', 420, 1, [[2, 96.35, 'Fernhill Market'], [9, 104.2, 'Fernhill Market'], [15, 88.75, 'Corner Pantry'], [20, 152.9, 'Fernhill Market']]],
    ['Eating out', 120, 1, [[7, 34.5, 'Saffron Table'], [14, 27.8, 'Little Oven']]],
    ['Coffee', 25, 1, [[4, 6.4, 'Tin Kettle'], [11, 7.1, 'Tin Kettle']]],
  ]],
  ['Transport', 'spend', 0, [
    ['Train', 160, 0, [[2, 80, 'Season ticket'], [16, 80, 'Season ticket']]],
    ['Bike repairs', 40, null, [[12, 58.25, 'Spoke & Chain']]],
  ]],
  ['Fun', 'spend', 1, [
    ['Cinema', 30, 1, [[8, 21, 'Orbit Screens']]],
    ['Gifts', 80, 1, []],
  ]],
  ['Travel', 'spend', 0, [
    ['Summer trip', 150, null, []],
  ]],
  ['Savings', 'savings', 1, [
    ['Emergency fund', 400, 2, [[2, 400, null]]],
    ['New sofa', 120, 2, [[2, 60, null]]],
  ]],
];

const INCOME = [2480, 2035]; // one salary per member
const VARY = [0.92, 1.06, 1]; // spending in each month, oldest first

/* The pending upload, for the review panel: [day, title, signed amount].
   Between them: payees earlier spending should place, payees nobody has seen,
   a long name, a purchase already typed in, a refund, one half of a
   move between the two accounts in each, a transfer to savings, and money in. */
const EVERYDAY = [
  [20, 'Fernhill Market', -152.9], // already in the budget
  [21, 'Fernhill Market', -61.45],
  [21, 'Tin Kettle', -3.8],
  [22, 'Little Oven', -31.2],
  [22, 'ALEX EVERYDAY TOP UP', 150],
  [22, 'Marlow & Finch Independent Booksellers and Stationers', -24.99],
  [23, 'Orbit Screens', 21], // refund
  [23, 'Corner Pantry', -12.35],
  [24, 'Petal Post', -36],
];
const MAIN = [
  [18, 'LANTERNET', -62],
  [19, 'QUILLON HARDWARE', -47.15],
  [20, 'SPOKE & CHAIN', -18.5],
  [21, 'TO EVERYDAY', -150],
  [21, 'TRANSFER TO RAINY DAY', -100],
  [22, 'J PEMBERTON', 45],
  [23, 'SEASON TICKET', -80],
];

/* Imported and confirmed in both earlier months, because the review places a
   payee by what past imports did with it: [day, title, amount, item, or null
   for a transfer]. The amounts are small, so those months stay near plan. */
const LEARNT_EVERYDAY = [
  [18, 'Fernhill Market', -8.2, 'Groceries'],
  [19, 'Corner Pantry', -4.6, 'Groceries'],
  [20, 'Tin Kettle', -3.4, 'Coffee'],
  [22, 'Little Oven', -9.5, 'Eating out'],
];
const LEARNT_MAIN = [
  [18, 'SEASON TICKET', -6, 'Train'],
  [21, 'TRANSFER TO RAINY DAY', -100, null],
];

function addStatements(db, repo, monthId, month, accounts, everyday, main) {
  const { addFile } = repo('imports');
  const [year, mm] = month.split('-');
  const dd = (day) => String(day).padStart(2, '0');
  const csv = (header, rows) => [header, ...rows].join('\n') + '\n';

  addFile(db, {
    monthId, accountId: accounts[1], filename: 'everyday-statement.csv',
    text: csv('ID,Created,Title,Amount', everyday.map(([day, title, amount], i) =>
      `tx_${month}_${i},"${dd(day)}/${mm}/${year.slice(2)}, 12:${dd(i)}",${title},${amount.toFixed(2)}`)),
  });
  addFile(db, {
    monthId, accountId: accounts[0], filename: 'main-statement.csv',
    text: csv('Transaction Date,Transaction Description,Debit Amount,Credit Amount', main.map(([day, title, amount]) =>
      `${dd(day)}/${mm}/${year},${title},${amount < 0 ? (-amount).toFixed(2) : ''},${amount > 0 ? amount.toFixed(2) : ''}`)),
  });
}

/** Gives every row of the month's upload its item, then imports it. */
function confirmStatements(db, repo, monthId, learnt) {
  const { getReview, updateRow, confirmBatch } = repo('imports');
  const review = getReview(db, monthId);
  const itemOf = new Map(learnt.map(([, title, , item]) => [title, item]));
  for (const row of review.accounts.flatMap((a) => a.rows)) {
    const item = itemOf.get(row.name);
    updateRow(db, row.id, item === null
      ? { kind: 'transfer' }
      : { categoryId: review.categories.find((c) => c.name === item).id, included: true });
  }
  confirmBatch(db, review.batch.id);
}

function seed(db, root, today = new Date()) {
  const repo = (name) => require(path.join(root, 'build', 'database', 'repositories', `${name}.js`));
  const months = repo('months');
  const { insertMember } = repo('members');
  const { insertAccount } = repo('accounts');
  const pence = (n) => Math.round(n * 100);

  db.transaction(() => {
    const members = MEMBERS.map(([name, color], sort_order) => insertMember(db, { name, color, sort_order }));
    const accounts = ACCOUNTS.map(([name, kind, owner, color], sort_order) =>
      insertAccount(db, { name, kind, owner_member_id: owner === null ? null : members[owner], color, sort_order }));
    const { createBank, setAccountBank } = repo('banks');
    setAccountBank(db, accounts[1], createBank(db, { name: 'Monzo', preset: 'monzo' }), null);
    setAccountBank(db, accounts[0], createBank(db, { name: 'Lloyds', preset: 'lloyds' }), null);
    const groups = GROUPS.map(([name, kind, col], sort_order) =>
      months.insertGroup(db, { name, kind, col, sort_order, collapsed: 0 }));

    VARY.forEach((factor, m) => {
      const date = new Date(today.getFullYear(), today.getMonth() - (VARY.length - 1 - m), 1);
      const month = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      const monthId = months.insertMonth(db, month);
      INCOME.forEach((amount, i) => months.insertIncome(db, {
        budget_month_id: monthId, household_member_id: members[i], label: 'Salary', amount_cents: pence(amount), sort_order: i,
      }));
      GROUPS.forEach(([, , , items], g) => items.forEach(([name, planned, account, entries]) => {
        const item = months.addItemByName(db, {
          monthId, groupId: groups[g], name, planned_cents: pence(planned),
          bank_account_id: account === null ? null : accounts[account],
        });
        for (const [day, amount, label] of entries) {
          months.insertActualEntry(db, {
            budget_item_id: item, spent_on: `${month}-${String(day).padStart(2, '0')}`,
            // Fixed costs (paid exactly as planned) stay fixed.
            amount_cents: pence(amount === planned ? amount : amount * factor), name: label, note: null,
          });
        }
      }));
      months.setActiveMonth(db, month);
      if (m === VARY.length - 1) {
        addStatements(db, repo, monthId, month, accounts, EVERYDAY, MAIN);
      } else {
        addStatements(db, repo, monthId, month, accounts, LEARNT_EVERYDAY, LEARNT_MAIN);
        confirmStatements(db, repo, monthId, [...LEARNT_EVERYDAY, ...LEARNT_MAIN]);
      }
    });
  })();
}

module.exports = { seed };
