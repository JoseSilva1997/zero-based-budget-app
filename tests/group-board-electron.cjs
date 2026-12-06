/* ============================================================
   Month Budget's two columns of group cards.

   Mounts the real store (against a fake window.api), useBudgetDrag and
   GroupBoard in the app's real stylesheet, in a hidden BrowserWindow wide
   enough for two columns. What it holds them to:

     - each card is in the column its group stores, not where its index
       would put it;
     - a group dragged onto the middle of a card swaps with it (the store
       calls groupSwap), and that card is marked while the pointer is on it;
     - a group dragged into the gap between two cards, onto a card's top or
       bottom edge, or into an empty column moves there (groupMove with the
       column and the card it lands before, or null for the end), and a drop
       line shows where while dragging;
     - a drop where the group already is does nothing and shows no line;
     - the handle's Left and Right arrows move a group to the other column at
       the same place or its end, and say so in the live region.

   Run with:  npx electron tests/group-board-electron.cjs
   ============================================================ */
const { app, BrowserWindow } = require('electron');
const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

app.disableHardwareAcceleration();

const root = path.join(__dirname, '..');
const outDir = path.join(app.getPath('temp'), 'house-budget-group-board-test');

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const PAGE_SUITE = /* js */ `
import { createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { StoreProvider, useStore } from './renderer/store.jsx';
import { GroupBoard, useBudgetDrag } from './renderer/MonthGroups.jsx';

const results = [];
const check = (name, cond, msg) => results.push({ name, ok: !!cond, msg: cond ? '' : (msg || '') });
// Timers, not animation frames: a hidden window may stop painting frames.
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 10)); };

/* The server: the global order, each group with its column. Invented names.
   By index Fun would sit on the left; it is stored on the right. */
const server = [
  { id: 1, name: 'Bills', col: 0 },
  { id: 4, name: 'Fun', col: 1 },
  { id: 2, name: 'Food', col: 0 },
  { id: 3, name: 'Car', col: 0 },
];
const calls = [];
const tree = () => ({
  id: 7, month: '2026-12', incomes: [],
  groups: server.map((g) => ({ id: g.id, name: g.name, column: g.col, isSavings: false, collapsed: true, kind: 'spend', icon: null, iconColor: null, items: [] })),
});
window.api = {
  bootstrap: async () => ({
    settings: { currency: '$', theme: 'slate', members: [], accounts: [] },
    monthList: [{ id: 7, month: '2026-12' }],
    activeMonth: '2026-12',
  }),
  monthSetActive: async () => ({ ok: true }),
  getMonth: async () => tree(),
  groupSwap: async (monthId, id, targetId) => {
    calls.push(['swap', monthId, id, targetId]);
    const a = server.findIndex((g) => g.id === id), b = server.findIndex((g) => g.id === targetId);
    const [ga, gb] = [server[a], server[b]];
    [ga.col, gb.col] = [gb.col, ga.col];
    server[a] = gb; server[b] = ga;
    return { ok: true };
  },
  groupMove: async (monthId, id, column, beforeId) => {
    calls.push(['move', monthId, id, column, beforeId]);
    const g = server.splice(server.findIndex((x) => x.id === id), 1)[0];
    g.col = column;
    server.splice(beforeId == null ? server.length : server.findIndex((x) => x.id === beforeId), 0, g);
    return { ok: true };
  },
  groupReorder: async (monthId, id, targetId, after) => {
    calls.push(['reorder', monthId, id, targetId, after]);
    const g = server.splice(server.findIndex((x) => x.id === id), 1)[0];
    server.splice(server.findIndex((x) => x.id === targetId) + (after ? 1 : 0), 0, g);
    return { ok: true };
  },
};

function Board() {
  const s = useStore();
  const month = s.state ? s.state.activeMonth : '';
  const drag = useBudgetDrag(month, s.dispatch);
  const m = s.state && s.state.months[month];
  if (!m) return null;
  return h(GroupBoard, { groups: m.groups, currency: '$', dispatch: s.dispatch, month, accounts: [], drag });
}

const host = () => document.getElementById('root');
const columns = () => [...host().querySelectorAll('.group-col')];
const namesIn = (col) => [...col.querySelectorAll('.group-card')].map((c) => c.querySelector('input[aria-label="Group name"]').value);
const layout = () => columns().map(namesIn);
const card = (name) => [...host().querySelectorAll('.group-card')].find((c) => c.querySelector('input[aria-label="Group name"]').value === name);
const lines = () => [...host().querySelectorAll('.group-drop-line')];
// The card a drop line sits just above, or 'end' when it is the column's last child.
const lineBefore = () => {
  const l = lines()[0];
  if (!l) return null;
  const next = l.nextElementSibling;
  return next ? next.querySelector('input[aria-label="Group name"]').value : 'end';
};
const fire = (el, type, y) => {
  const r = el.getBoundingClientRect();
  el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: y, dataTransfer: new DataTransfer() }));
};
const mid = (el) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
const grab = async (name) => { fire(card(name), 'dragstart', mid(card(name))); await settle(); };
const over = async (el, y) => { fire(el, 'dragover', y); await settle(); };
const drop = async (el, y) => { fire(el, 'drop', y); fire(el, 'dragend', y); await settle(); };
const lastCall = () => JSON.stringify(calls[calls.length - 1] || null);

window.__runTests = async () => {
  const stalled = new Promise((_, reject) => setTimeout(() => reject(new Error('stalled after ' + results.length + ' checks')), 20000));
  try { await Promise.race([suite(), stalled]); } catch (err) { check('the suite ran to the end', false, String(err && err.stack || err)); }
  return results;
};

async function suite() {
  createRoot(host()).render(h(StoreProvider, null, h(Board)));
  await settle();

  check('two columns side by side', columns().length === 2 && columns()[0].getBoundingClientRect().left < columns()[1].getBoundingClientRect().left);
  check('each card is in the column its group stores, not by index',
    JSON.stringify(layout()) === JSON.stringify([['Bills', 'Food', 'Car'], ['Fun']]), JSON.stringify(layout()));

  /* Onto the middle of a card: a swap. */
  await grab('Car');
  await over(card('Fun'), mid(card('Fun')));
  check('the card under the pointer is marked as the swap', card('Fun').classList.contains('is-swap-target'));
  check('and no drop line shows', lines().length === 0, String(lines().length));
  await drop(card('Fun'), mid(card('Fun')));
  check('a drop on a card swaps the two', lastCall() === JSON.stringify(['swap', 7, 3, 4]), lastCall());
  check('they trade places and columns', JSON.stringify(layout()) === JSON.stringify([['Bills', 'Food', 'Fun'], ['Car']]), JSON.stringify(layout()));

  /* Into the gap between two cards: an insert. */
  await grab('Car');
  const gapY = (card('Bills').getBoundingClientRect().bottom + card('Food').getBoundingClientRect().top) / 2;
  await over(columns()[0], gapY);
  check('a drop line shows in the gap', lines().length === 1 && lineBefore() === 'Food', String(lineBefore()));
  check('and no card is marked as a swap', !host().querySelector('.is-swap-target'));
  await drop(columns()[0], gapY);
  check('a drop in the gap moves it there', lastCall() === JSON.stringify(['move', 7, 3, 0, 2]), lastCall());
  check('it lands between the two', JSON.stringify(layout()) === JSON.stringify([['Bills', 'Car', 'Food', 'Fun'], []]), JSON.stringify(layout()));
  check('the line goes when the drag ends', lines().length === 0);

  /* Into an empty column: its end. */
  await grab('Food');
  const emptyY = columns()[1].getBoundingClientRect().top + 10;
  await over(columns()[1], emptyY);
  check('an empty column shows the line', lines().length === 1 && lineBefore() === 'end' && columns()[1].contains(lines()[0]), String(lineBefore()));
  await drop(columns()[1], emptyY);
  check('a drop in an empty column moves it there', lastCall() === JSON.stringify(['move', 7, 2, 1, null]), lastCall());
  check('alone in the right column', JSON.stringify(layout()) === JSON.stringify([['Bills', 'Car', 'Fun'], ['Food']]), JSON.stringify(layout()));

  /* A card's top edge: before it. Where it already is: nothing. */
  const before = calls.length;
  await grab('Bills');
  await over(card('Car'), card('Car').getBoundingClientRect().top + 3);
  check('above the card just after it, no line shows', lines().length === 0, String(lineBefore()));
  await drop(card('Car'), card('Car').getBoundingClientRect().top + 3);
  check('and the drop does nothing', calls.length === before, lastCall());

  await grab('Fun');
  const topY = card('Bills').getBoundingClientRect().top + 3;
  await over(card('Bills'), topY);
  check("a card's top edge shows the line above it", lineBefore() === 'Bills', String(lineBefore()));
  check('not a swap', !card('Bills').classList.contains('is-swap-target'));
  await drop(card('Bills'), topY);
  check("a drop on a card's top edge moves it before that card", lastCall() === JSON.stringify(['move', 7, 4, 0, 1]), lastCall());

  /* The last card's bottom edge: the end of the column. */
  await grab('Fun');
  const lastY = card('Car').getBoundingClientRect().bottom - 3;
  await over(card('Car'), lastY);
  check("the last card's bottom edge shows the line at the end", lineBefore() === 'end' && columns()[0].contains(lines()[0]), String(lineBefore()));
  await drop(card('Car'), lastY);
  check('a drop there moves it to the end of the column', lastCall() === JSON.stringify(['move', 7, 4, 0, null]), lastCall());
  check('the left column ends with it', JSON.stringify(layout()) === JSON.stringify([['Bills', 'Car', 'Fun'], ['Food']]), JSON.stringify(layout()));

  /* Keyboard: Left and Right cross columns, Up and Down stay in one. */
  const handle = (name) => card(name).querySelector('.group-head-handle');
  const key = async (name, k) => { handle(name).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })); await settle(); };
  const live = () => (document.getElementById('reorder-live') || {}).textContent || '';
  await key('Car', 'ArrowRight');
  check('Right moves it to the same place in the other column', lastCall() === JSON.stringify(['move', 7, 3, 1, null]), lastCall());
  check('and says so', /Car moved to the right column, position 2 of 2/.test(live()), live());
  check('it is there', JSON.stringify(layout()) === JSON.stringify([['Bills', 'Fun'], ['Food', 'Car']]), JSON.stringify(layout()));
  await key('Bills', 'ArrowRight');
  check('Right from the top lands before the top card there', lastCall() === JSON.stringify(['move', 7, 1, 1, 2]), lastCall());
  const n = calls.length;
  await key('Fun', 'ArrowRight');
  check('the left column can be emptied', JSON.stringify(layout()) === JSON.stringify([[], ['Fun', 'Bills', 'Food', 'Car']]), JSON.stringify(layout()));
  await key('Fun', 'ArrowRight');
  check('Right in the right column moves nothing', calls.length === n + 1 && /Fun is already in the right column/.test(live()), live());
  await key('Car', 'ArrowUp');
  check('Up stays in the column', lastCall() === JSON.stringify(['reorder', 7, 3, 2, false]), lastCall());
}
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
    });
    fs.copyFileSync(path.join(root, 'renderer/app.css'), path.join(outDir, 'app.css'));
    fs.cpSync(path.join(root, 'renderer/styles'), path.join(outDir, 'styles'), { recursive: true });
    fs.cpSync(path.join(root, 'assets/fonts'), path.join(outDir, 'fonts'), { recursive: true });
    fs.writeFileSync(
      path.join(outDir, 'index.html'),
      `<!DOCTYPE html><html data-theme="slate"><head><meta charset="utf-8"><link rel="stylesheet" href="${pathToFileURL(path.join(outDir, 'app.css')).href}">` +
        '<style>#root { width: 1100px; padding: 40px; }</style></head>' +
        '<body><div id="root"></div><script src="suite.js"></script></body></html>',
      'utf8'
    );

    win = new BrowserWindow({ show: false, width: 1400, height: 1000, useContentSize: true, webPreferences: { contextIsolation: false, sandbox: false } });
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
    assert(failed.length === 0, `${failed.length}/${results.length} group board assertions failed`);
    assert(pageErrors.length === 0, `console errors in the renderer: ${pageErrors.join(' | ')}`);

    console.log(`GROUP_BOARD_OK ${results.length} assertions`);
  } catch (err) {
    console.error('GROUP_BOARD_FAIL', err && err.message ? err.message : err);
    code = 1;
  } finally {
    if (win && !win.isDestroyed()) win.destroy();
    fs.rmSync(outDir, { recursive: true, force: true });
    // app.exit, not process.exitCode + app.quit: quitting resets the code to 0,
    // which would let a failure here pass silently in the npm test chain.
    app.exit(code);
  }
});
