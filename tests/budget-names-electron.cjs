/* ============================================================
   Month Budget name fields renderer test.

   Mounts the real GroupCard in a hidden BrowserWindow, in the app's real
   stylesheet and its real font, inside a group grid as wide as the app's at
   its default 1280px window. What it holds the group and item name fields to:

     - each is as wide as its own text: a short name's field is narrower than
       the room it sits in, and a name that fits shows in full (the field's
       scrollWidth is not over its clientWidth);
     - a name too long for the row grows up to the figures and no further,
       and ends in an ellipsis rather than a hard clip;
     - an item's entry-count badge stays right after its name.

   The store is stubbed: GroupCard reads only its toast from it.

   Run with:  npx electron tests/budget-names-electron.cjs
   ============================================================ */
const { app, BrowserWindow } = require('electron');
const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

app.disableHardwareAcceleration();

const root = path.join(__dirname, '..');
const outDir = path.join(app.getPath('temp'), 'house-budget-budget-names-test');

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const STORE_STUB = `export const useStore = () => ({ toast() {}, reusableItems: [], state: {}, getMonth() { return null; } });`;

const LONG = 'Weekend trips, the camper van, campsites and ferry crossings to the islands';

const PAGE_SUITE = /* js */ `
import { createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { GroupCard } from './renderer/MonthGroups.jsx';

const results = [];
const check = (name, cond, msg) => results.push({ name, ok: !!cond, msg: cond ? '' : (msg || '') });

const accounts = [{ id: 'a1', name: 'Main', color: '#888888', type: 'main' }];
const item = (id, name, n) => ({ id, name, account: 'a1', allocated: 100, actuals: Array.from({ length: n }, (_, i) => ({ id: id + '-' + i, amount: 1, date: '2026-12-01', note: '' })), inEarlierMonths: false });
const group = (id, name, items) => ({ id, name, items, isSavings: false, collapsed: false, icon: null, iconColor: null });
const groups = [
  group('g1', 'Home', [item('i1', 'Rent', 1), item('i2', ${JSON.stringify(LONG)}, 3)]),
  group('g2', 'Children, school and clubs', [item('i3', 'Emergency fund', 0)]),
  group('g3', ${JSON.stringify(LONG)}, [item('i4', 'Gym', 0)]),
];
const drag = { group: null, item: null, overGroup: null, overItem: null };

const rect = (el) => el.getBoundingClientRect();
const fieldFor = (label, value) => [...document.querySelectorAll('input[aria-label="' + label + '"]')].find((i) => i.value === value);

window.__runTests = async () => {
  await document.fonts.load('600 15px "Plus Jakarta Sans"');
  const host = document.getElementById('root');
  flushSync(() => createRoot(host).render(h('div', { className: 'group-grid' },
    groups.map((g) => h('div', { key: g.id, className: 'group-col' },
      h(GroupCard, { group: g, groups, currency: 'GBP', dispatch: () => {}, month: '2026-12', accounts, drag })))
  )));
  await document.fonts.ready;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

  /* A name that fits shows in full. */
  const fits = (el) => el.scrollWidth <= el.clientWidth;
  const emergency = fieldFor('Item name', 'Emergency fund');
  check('the item "Emergency fund" shows in full', fits(emergency), 'scrollWidth ' + emergency.scrollWidth + ' > clientWidth ' + emergency.clientWidth);
  const children = fieldFor('Group name', 'Children, school and clubs');
  check('the group "Children, school and clubs" shows in full', fits(children), 'scrollWidth ' + children.scrollWidth + ' > clientWidth ' + children.clientWidth);
  for (const [label, value] of [['Item name', 'Rent'], ['Item name', 'Gym'], ['Group name', 'Home']]) {
    const f = fieldFor(label, value);
    check(label + ' "' + value + '" shows in full', fits(f), 'scrollWidth ' + f.scrollWidth + ' > clientWidth ' + f.clientWidth);
  }

  /* A short name's field is as wide as its text, not as wide as its room. */
  const rent = fieldFor('Item name', 'Rent');
  const rentCol = rent.closest('.group-name-col');
  check('a short item name is narrower than its cell', rect(rent).width < rect(rentCol).width / 2,
    'field ' + rect(rent).width + ' in a cell of ' + rect(rentCol).width);
  const home = fieldFor('Group name', 'Home');
  const homeCol = home.closest('.group-name-col');
  check('a short group name is narrower than its cell', rect(home).width < rect(homeCol).width / 2,
    'field ' + rect(home).width + ' in a cell of ' + rect(homeCol).width);

  /* The badge sits right after the name. */
  const badge = rent.closest('.item-name-line').querySelector('.item-spend-count');
  const after = rect(badge).left - rect(rent).right;
  check('the entry-count badge sits right after the item name', after >= 0 && after <= 12, 'gap ' + after);

  /* A very long name grows up to the figures, then ends in an ellipsis. */
  const longItem = fieldFor('Item name', ${JSON.stringify(LONG)});
  const longItemMoney = longItem.closest('.budget-row').querySelector('.item-money');
  const longBadge = longItem.closest('.item-name-line').querySelector('.item-spend-count');
  const itemGap = rect(longItemMoney).left - rect(longBadge).right;
  check('a long item name and its badge reach the figures', itemGap >= 0 && itemGap <= 24, 'gap to the figures ' + itemGap);
  check('a long item name is cut', longItem.scrollWidth > longItem.clientWidth);
  check('a long item name ends in an ellipsis', getComputedStyle(longItem).textOverflow === 'ellipsis', getComputedStyle(longItem).textOverflow);

  const longGroup = fieldFor('Group name', ${JSON.stringify(LONG)});
  const longGroupMoney = longGroup.closest('.budget-row').querySelector('.group-money');
  const groupGap = rect(longGroupMoney).left - rect(longGroup).right;
  check('a long group name reaches the figures', groupGap >= 0 && groupGap <= 24, 'gap to the figures ' + groupGap);
  check('a long group name is cut', longGroup.scrollWidth > longGroup.clientWidth);
  check('a long group name ends in an ellipsis', getComputedStyle(longGroup).textOverflow === 'ellipsis', getComputedStyle(longGroup).textOverflow);

  /* The figures still end in one line down the card: the group's and the
     items' right edges agree. */
  const card = longGroup.closest('.group-card');
  const rights = [...card.querySelectorAll('.group-money, .item-money')].map((el) => Math.round(rect(el).right));
  check('the figures keep one right edge', rights.every((r) => Math.abs(r - rights[0]) <= 12), rights.join(', '));

  return results;
};
`;

app.whenReady().then(async () => {
  let win = null;
  let code = 0;
  try {
    fs.rmSync(outDir, { recursive: true, force: true });
    fs.mkdirSync(outDir, { recursive: true });
    await esbuild.build({
      stdin: { contents: PAGE_SUITE, resolveDir: root, loader: 'jsx', sourcefile: 'suite.jsx' },
      bundle: true,
      format: 'iife',
      platform: 'browser',
      target: 'chrome120',
      jsx: 'automatic',
      define: { 'process.env.NODE_ENV': '"development"' },
      outfile: path.join(outDir, 'suite.js'),
      plugins: [{
        name: 'store-stub',
        setup(b) {
          b.onResolve({ filter: /\/store\.jsx$/ }, () => ({ path: 'store', namespace: 'store-stub' }));
          b.onLoad({ filter: /.*/, namespace: 'store-stub' }, () => ({ contents: STORE_STUB, loader: 'js' }));
        },
      }],
    });
    // The stylesheet laid out as the app ships it (renderer/dist): app.css
    // beside styles/, and the fonts in fonts/, where tokens.css's ../fonts/
    // url()s look. The real font, because whether a name fits is a question
    // about its glyphs' widths.
    fs.copyFileSync(path.join(root, 'renderer/app.css'), path.join(outDir, 'app.css'));
    fs.cpSync(path.join(root, 'renderer/styles'), path.join(outDir, 'styles'), { recursive: true });
    fs.cpSync(path.join(root, 'assets/fonts'), path.join(outDir, 'fonts'), { recursive: true });
    fs.writeFileSync(
      path.join(outDir, 'index.html'),
      // 952px: the group grid's width in the app at its default 1280x860 window.
      `<!DOCTYPE html><html data-theme="slate"><head><meta charset="utf-8"><link rel="stylesheet" href="${pathToFileURL(path.join(outDir, 'app.css')).href}">` +
        '<style>#root { width: 952px; }</style></head>' +
        '<body><div id="root"></div><script src="suite.js"></script></body></html>',
      'utf8'
    );

    win = new BrowserWindow({ show: false, width: 1280, height: 900, useContentSize: true, webPreferences: { contextIsolation: false, sandbox: false } });
    const pageErrors = [];
    win.webContents.on('console-message', (...args) => {
      const e = args[0];
      const level = typeof e === 'object' && e ? e.level : args[1];
      const message = typeof e === 'object' && e ? e.message : args[2];
      if (level === 'error' || level === 3) pageErrors.push(message);
    });
    await win.loadFile(path.join(outDir, 'index.html'));
    const results = await win.webContents.executeJavaScript('window.__runTests()');

    assert(Array.isArray(results) && results.length > 0, 'the page suite returned nothing');
    const failed = results.filter((r) => !r.ok);
    for (const f of failed) console.error(`  FAIL ${f.name}${f.msg ? ` (${f.msg.slice(0, 400)})` : ''}`);
    assert(failed.length === 0, `${failed.length}/${results.length} name field assertions failed`);
    assert(pageErrors.length === 0, `console errors in the renderer: ${pageErrors.join(' | ')}`);

    console.log(`BUDGET_NAMES_OK ${results.length} assertions`);
  } catch (err) {
    console.error('BUDGET_NAMES_FAIL', err && err.message ? err.message : err);
    code = 1;
  } finally {
    if (win && !win.isDestroyed()) win.destroy();
    fs.rmSync(outDir, { recursive: true, force: true });
    // app.exit, not process.exitCode + app.quit: quitting resets the code to 0,
    // which would let a failure here pass silently in the npm test chain.
    app.exit(code);
  }
});
