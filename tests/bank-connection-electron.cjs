/* ============================================================
   Settings > Bank connection renderer test.

   Mounts the real BankConnectionSection, with the app's real stylesheet, in a
   hidden BrowserWindow against a fake window.api that has a saved BankSync
   key and two bank accounts. What it holds the section to:

     - a bank account's name is an inline field: editing it goes through
       bankSyncRename and the list shows what comes back; clearing it sends
       an empty name (main restores BankSync's label);
     - Refresh list is disabled, busy and shows a spinner while the refresh
       is pending, and comes back when it settles;
     - the name is set at the list row's 13px, not the field's default;
     - hovering an account select does not change its size (the mouse is
       really moved over it, through the DevTools protocol);
     - "Which account is which" and its prose sit at the top of their row,
       level with the account list, not halfway down it;
     - Save key sits on the key field's line, after it;
     - the section draws no heading of its own (the Settings page titles it).

   Run with:  npx electron tests/bank-connection-electron.cjs
   ============================================================ */
const { app, BrowserWindow } = require('electron');
const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

app.disableHardwareAcceleration();

const root = path.join(__dirname, '..');
const outDir = path.join(app.getPath('temp'), 'house-budget-bank-connection-test');

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const PAGE_SUITE = /* js */ `
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { BankConnectionSection } from './renderer/BankConnection.jsx';

const results = [];
const check = (name, cond, msg) => results.push({ name, ok: !!cond, msg: cond ? '' : (msg || '') });
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };

const accounts = [
  { id: 1, name: 'Main', type: 'main' },
  { id: 2, name: 'Joint', type: 'joint' },
];
let bankAccounts = [
  { key: 'b1/a1', label: 'Example Bank Everyday ••1234', bankLabel: 'Example Bank Everyday ••1234', currency: 'GBP', linkedAccountId: 1 },
  { key: 'b1/a2', label: 'Example Bank Saver', bankLabel: 'Example Bank Saver', currency: 'GBP', linkedAccountId: null },
];
const status = () => ({ encryptionAvailable: true, hasKey: true, accounts: bankAccounts.map((a) => ({ ...a })) });
const calls = { renames: [], refreshes: 0 };
let releaseRefresh = null;
window.api = {
  bankSyncStatus: async () => status(),
  bankSyncRename: async (key, name) => {
    calls.renames.push([key, name]);
    bankAccounts = bankAccounts.map((a) => (a.key === key ? { ...a, label: name || a.bankLabel } : a));
    return status();
  },
  bankSyncRefresh: () => { calls.refreshes += 1; return new Promise((r) => { releaseRefresh = () => r(status()); }); },
  bankSyncLink: async () => status(),
  bankSyncForget: async () => status(),
  bankSyncSaveKey: async () => status(),
};
const toasts = [];
const host = document.getElementById('root');
const text = () => host.textContent;
const byLabel = (label) => host.querySelector('[aria-label="' + label + '"]');
const refreshButton = () => [...host.querySelectorAll('button')].find((b) => b.textContent.includes('Refresh list'));
const setText = (el, v) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
};

window.__mount = async () => {
  createRoot(host).render(createElement(BankConnectionSection, { accounts, toast: (m, k) => toasts.push([m, k]) }));
  await settle();
  await settle();
};

window.__runTests = async () => {
  /* ---- no heading of its own ----------------------------------------- */
  check('draws no section heading', !host.querySelector('.section-head, h2'), host.innerHTML.slice(0, 200));

  /* ---- the title sits at the top of its row -------------------------- */
  const list = host.querySelector('.bank-links');
  const prose = list.closest('.set-row').firstElementChild;
  const tops = [prose.getBoundingClientRect().top, list.parentElement.getBoundingClientRect().top];
  check('Which account is which is level with the top of the list', Math.abs(tops[0] - tops[1]) < 1, tops.join(' / '));

  /* ---- Save key follows the key field on its line ------------------- */
  const keyBox = byLabel('BankSync API key').getBoundingClientRect();
  const saveBox = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Save key').getBoundingClientRect();
  check('Save key is on the line of the key field',
    Math.abs((keyBox.top + keyBox.bottom) - (saveBox.top + saveBox.bottom)) < 2, keyBox.top + ' / ' + saveBox.top);
  check('and comes after it', saveBox.left >= keyBox.right, keyBox.right + ' / ' + saveBox.left);

  /* ---- the name is editable ------------------------------------------ */
  const name = byLabel('Name for Example Bank Saver');
  check('the name is an inline field', name && name.tagName === 'INPUT' && name.value === 'Example Bank Saver', text());
  if (name) {
    name.focus();
    setText(name, 'Rainy day pot');
    name.blur();
    await settle();
  }
  check('a rename goes through the bridge', JSON.stringify(calls.renames) === '[["b1/a2","Rainy day pot"]]', JSON.stringify(calls.renames));
  const renamed = byLabel('Name for Rainy day pot');
  check('and the list shows the new name', !!renamed && renamed.value === 'Rainy day pot', host.innerHTML.slice(0, 400));
  check('the select follows the name', !!byLabel('Account for Rainy day pot'));
  if (renamed) {
    renamed.focus();
    setText(renamed, '');
    renamed.blur();
    await settle();
  }
  check('clearing it sends an empty name', JSON.stringify(calls.renames[1]) === '["b1/a2",""]', JSON.stringify(calls.renames));
  check('and BankSync\\'s label is back', !!byLabel('Name for Example Bank Saver'));
  const same = byLabel('Name for Example Bank Saver');
  if (same) { same.focus(); same.blur(); await settle(); }
  check('an unchanged name is not sent', calls.renames.length === 2, JSON.stringify(calls.renames));

  /* ---- the name's size ----------------------------------------------- */
  const n = byLabel('Name for Example Bank Saver');
  const fs = n ? getComputedStyle(n).fontSize : '';
  check('the name is set at 13px', fs === '13px', fs);
  check('the name takes at most 60 characters', n && n.maxLength === 60, n && String(n.maxLength));

  /* ---- Refresh shows it is working ----------------------------------- */
  const btn = refreshButton();
  const removeKey = () => [...host.querySelectorAll('button')].find((b) => b.textContent.includes('Remove key'));
  const select = () => byLabel('Account for Example Bank Saver');
  const nameField = () => byLabel('Name for Example Bank Saver');
  check('Refresh starts enabled, with no spinner', btn && !btn.disabled && !btn.querySelector('.spinner') && btn.getAttribute('aria-busy') !== 'true');
  const restWidth = btn.getBoundingClientRect().width;
  const removeX = removeKey().getBoundingClientRect().x;
  btn.click();
  await settle();
  const busy = refreshButton();
  check('while waiting, Refresh is disabled', busy.disabled);
  check('while waiting, Refresh is busy', busy.getAttribute('aria-busy') === 'true');
  check('while waiting, Refresh shows a spinner inside it', !!busy.querySelector('.spinner'));
  check('while waiting, Refresh keeps its width', busy.getBoundingClientRect().width === restWidth, restWidth + ' -> ' + busy.getBoundingClientRect().width);
  check('and Remove key does not move', removeKey().getBoundingClientRect().x === removeX);
  check('while waiting, Refresh is still named Refresh list', busy.getAttribute('aria-label') === 'Refresh list' || getComputedStyle(busy.querySelector('.btn-label') || busy).visibility === 'visible');
  check('only one refresh is asked for', calls.refreshes === 1, String(calls.refreshes));
  check('while waiting, Remove key is disabled', removeKey().disabled);
  check('while waiting, the selects are disabled', select().disabled);
  check('while waiting, the names cannot be edited', nameField().disabled);
  check('a disabled control looks it', getComputedStyle(removeKey()).opacity === '0.4' && getComputedStyle(select()).opacity === '0.4',
    getComputedStyle(removeKey()).opacity + ' / ' + getComputedStyle(select()).opacity);
  // A link answered while the refresh is still out must not free the buttons.
  select().disabled = false;
  select().value = '2';
  select().dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  check('another write settling mid-refresh keeps Refresh disabled', refreshButton().disabled && refreshButton().getAttribute('aria-busy') === 'true');
  check('and the rest disabled', removeKey().disabled && nameField().disabled);
  releaseRefresh();
  await settle();
  const done = refreshButton();
  check('after it settles, Refresh is enabled again', !done.disabled && done.getAttribute('aria-busy') !== 'true');
  check('and the spinner is gone', !done.querySelector('.spinner'));
  check('and the rest is enabled again', !removeKey().disabled && !select().disabled && !nameField().disabled);

  return results;
};

/* The other select.btn variants, with the classes their screens give them
   (Settings.jsx's funding-account selects, History.jsx's compare pair), so
   the stylesheet's hover rules are held to the same promise. Sized to their
   value here, so a padding change shows as a width change too. */
const others = document.createElement('div');
others.className = 'hover-fixtures';
others.innerHTML =
  '<select class="btn btn-sm account-select" aria-label="Household account type"><option>Main account</option></select> ' +
  '<select class="btn btn-sm hist-cmp-sel" aria-label="History compare month"><option>October 2026</option></select>';
document.body.prepend(others); // above the section, so in view

window.__selectBox = (label) => {
  const s = document.querySelector('[aria-label="' + label + '"]');
  const r = s.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2, width: r.width, height: r.height,
    hovered: s.matches(':hover'), gutter: getComputedStyle(s).paddingRight };
};
`;

app.whenReady().then(async () => {
  let win = null;
  let code = 0;
  try {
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
    fs.writeFileSync(
      path.join(outDir, 'index.html'),
      `<!DOCTYPE html><html data-theme="obsidian"><head><link rel="stylesheet" href="${pathToFileURL(path.join(root, 'renderer', 'app.css')).href}"></head>` +
        '<body><div id="root"></div><script src="suite.js"></script></body></html>',
      'utf8'
    );

    win = new BrowserWindow({ show: false, width: 1100, height: 800, webPreferences: { contextIsolation: false, sandbox: false } });
    const pageErrors = [];
    win.webContents.on('console-message', (...args) => {
      const e = args[0];
      const level = typeof e === 'object' && e ? e.level : args[1];
      const message = typeof e === 'object' && e ? e.message : args[2];
      if (level === 'error' || level === 3) pageErrors.push(message);
    });
    await win.loadFile(path.join(outDir, 'index.html'));
    await win.webContents.executeJavaScript('window.__mount()');

    /* Hover first, before the rest of the suite moves anything: the real
       mouse goes over the select and its box must not move. */
    const dbg = win.webContents.debugger;
    dbg.attach('1.3');
    const move = (x, y) => dbg.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    const hover = [];
    const SELECTS = [
      ['Account for Example Bank Everyday ••1234', 'the bank select', '26px'],
      ['Household account type', 'Household\'s account select', '8px'],
      ['History compare month', 'History\'s compare select', '8px'],
    ];
    for (const [label, what, gutter] of SELECTS) {
      await move(1090, 790);
      await new Promise((r) => setTimeout(r, 300));
      const box = `window.__selectBox(${JSON.stringify(label)})`;
      const before = await win.webContents.executeJavaScript(box);
      await move(before.x, before.y);
      await new Promise((r) => setTimeout(r, 300)); // past the .14s transitions
      const after = await win.webContents.executeJavaScript(box);
      hover.push(
        { name: `the mouse is really over ${what}`, ok: after.hovered && !before.hovered, msg: JSON.stringify([before.hovered, after.hovered]) },
        { name: `hovering ${what} keeps its width`, ok: before.width === after.width, msg: `${before.width} -> ${after.width}` },
        { name: `hovering ${what} keeps its height`, ok: before.height === after.height, msg: `${before.height} -> ${after.height}` },
        { name: `hovering ${what} keeps its chevron gutter`, ok: before.gutter === after.gutter, msg: `${before.gutter} -> ${after.gutter}` },
        { name: `${what} has its ${gutter} chevron gutter at rest`, ok: before.gutter === gutter, msg: before.gutter },
      );
    }
    await move(1090, 790);
    dbg.detach();

    const results = hover.concat(await win.webContents.executeJavaScript('window.__runTests()'));

    assert(Array.isArray(results) && results.length > 3, 'the page suite returned nothing');
    const failed = results.filter((r) => !r.ok);
    for (const f of failed) console.error(`  FAIL ${f.name}${f.msg ? ` (${f.msg})` : ''}`);
    assert(failed.length === 0, `${failed.length}/${results.length} bank connection assertions failed`);
    assert(pageErrors.length === 0, `console errors in the renderer: ${pageErrors.join(' | ')}`);

    console.log(`BANK_CONNECTION_OK ${results.length} assertions`);
  } catch (err) {
    console.error('BANK_CONNECTION_FAIL', err && err.message ? err.message : err);
    code = 1;
  } finally {
    if (win && !win.isDestroyed()) win.destroy();
    fs.rmSync(outDir, { recursive: true, force: true });
    app.exit(code);
  }
});
