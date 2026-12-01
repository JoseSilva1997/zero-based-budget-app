/* ============================================================
   Settings hub renderer test.

   Mounts the real SettingsScreen inside the real store, in a hidden
   BrowserWindow, against a fake window.api. What it holds the screen to:

     - Settings opens on a hub that lists the categories, in order, and shows
       no setting controls of its own;
     - Bank connection is listed only when the bridge offers it;
     - clicking a category shows only that category's settings, under a page
       with a "Back to Settings" arrow;
     - the arrow returns to the hub, with focus back on the category left;
     - General offers only $, £ and € as the currency symbol;
     - a dialog opened from a category page (remove member) still works;
     - after a mouse click the moved focus shows no ring, after a keyboard
       activation it does;
     - in the whole app shell, Settings from the sidebar or the Go menu
       always opens the hub, even from a category page.

   esbuild compiles the JSX (the same bundler the app ships with).

   Run with:  npx electron tests/settings-hub-electron.cjs
   ============================================================ */
const { app, BrowserWindow } = require('electron');
const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

app.disableHardwareAcceleration();

const root = path.join(__dirname, '..');
const outDir = path.join(app.getPath('temp'), 'house-budget-settings-hub-test');

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

const PAGE_SUITE = /* js */ `
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { StoreProvider, useStore } from './renderer/store.jsx';
import { SettingsScreen } from './renderer/Settings.jsx';

const results = [];
const check = (name, cond, msg) => results.push({ name, ok: !!cond, msg: cond ? '' : (msg || '') });
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };

// An invented household: two members, two accounts.
const fakeApi = (withBank) => ({
  bootstrap: async () => ({
    settings: {
      currency: '£', theme: 'obsidian', autoBackup: 'off', lastBackup: null,
      members: [{ id: 'm1', name: 'Robin', color: '#2fbf87' }, { id: 'm2', name: 'Kit', color: '#5b8def' }],
      accounts: [{ id: 1, name: 'Daily pot', type: 'main', owner: null, color: '#5b8def' }],
    },
    monthList: [{ id: 1, month: '2026-11' }],
    activeMonth: '2026-11',
  }),
  getMonth: async () => ({ month: '2026-11', incomes: [], groups: [] }),
  categories: async () => [{ id: 1, name: 'Groceries', groupId: 10, groupName: 'Bills', archived: false, lines: 2, entries: 5 }],
  shortcuts: async () => [{ group: 'Actions', label: 'New month', keys: ['Ctrl', 'N'] }],
  appVersion: async () => '9.9.9',
  cloudStatus: async () => ({ folder: null }),
  ...(withBank ? { bankSyncStatus: async () => ({ encryptionAvailable: true, hasKey: false, accounts: [] }) } : {}),
});

function Host() {
  const { state, dispatch, toast } = useStore();
  if (!state) return null;
  return createElement(SettingsScreen, { state, dispatch, currency: state.settings.currency, toast });
}

const host = document.getElementById('root');
const text = () => host.textContent;
const byLabel = (label) => document.querySelector('[aria-label="' + label + '"]');
const hubRow = (name) => host.querySelector('[data-settings-category="' + name + '"]');
const hubNames = () => [...host.querySelectorAll('[data-settings-category]')].map((b) => b.getAttribute('data-settings-category'));
const back = () => byLabel('Back to Settings');
const dialog = () => document.querySelector('[role="dialog"]');
const press = async (el, name) => {
  check(name + ' is there to press', !!el, text());
  if (el) el.click();
  await settle();
};
// A mouse click: detail is the click count, which a keyboard activation
// (Enter or Space on a button) leaves at 0, as el.click() does.
const pointerPress = async (el, name) => {
  check(name + ' is there to press', !!el, text());
  if (el) el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
  await settle();
};
const ringed = (el) => !!el && el.matches(':focus-visible');

// What each category's page must show, and a marker for each that must NOT
// appear anywhere else.
const MARKERS = {
  'General': () => !!byLabel('Currency symbol'),
  'Appearance': () => !!byLabel('Theme'),
  'Household': () => !!byLabel('Member name') && !!byLabel('Account name'),
  'Categories': () => text().includes('Groceries') && !!byLabel('Archive Groceries'),
  'Data & backup': () => !!byLabel('Automatic backups') && text().includes('Restore from backup')
    && text().includes('Cloud backup folder') && text().includes('Open data folder'),
  'Bank connection': () => text().includes('BankSync API key'),
  'Shortcuts': () => text().includes('From the application menu'),
};
const ORDER = ['General', 'Appearance', 'Household', 'Categories', 'Data & backup', 'Bank connection', 'Shortcuts'];

async function mount(withBank) {
  window.api = fakeApi(withBank);
  host.innerHTML = '';
  const r = createRoot(host);
  r.render(createElement(StoreProvider, null, createElement(Host)));
  await settle();
  return r;
}

window.__runTests = async () => {
  let r = await mount(true);

  /* ---- (a) the hub ---------------------------------------------------- */
  check('opens titled Settings', text().includes('Settings'), text());
  check('lists the categories in order', JSON.stringify(hubNames()) === JSON.stringify(ORDER), JSON.stringify(hubNames()));
  check('each category is a real button', ORDER.every((n) => hubRow(n) && hubRow(n).tagName === 'BUTTON'), JSON.stringify(hubNames()));
  check('each row carries a one-line summary', ORDER.every((n) => hubRow(n) && hubRow(n).querySelector('.settings-cat-sub') && hubRow(n).querySelector('.settings-cat-sub').textContent.trim().length > 0));
  check('each row carries an icon', ORDER.every((n) => hubRow(n) && hubRow(n).querySelector('svg')));
  check('no setting controls on the hub', Object.entries(MARKERS).every(([, m]) => !m()), text());
  check('no radiogroups on the hub', !host.querySelector('[role="radiogroup"]'));
  check('no back arrow on the hub', !back());

  /* ---- (b) + (c) each category, and back ------------------------------ */
  for (const name of ORDER) {
    await press(hubRow(name), 'Open ' + name);
    check(name + ': shows its settings', MARKERS[name](), text());
    const others = Object.entries(MARKERS).filter(([n]) => n !== name).filter(([, m]) => m()).map(([n]) => n);
    check(name + ': shows no other category', others.length === 0, others.join(', '));
    check(name + ': the hub list is gone', hubNames().length === 0, JSON.stringify(hubNames()));
    check(name + ': has a back arrow', back() && back().tagName === 'BUTTON');
    check(name + ': focus lands on the back arrow', document.activeElement === back(), document.activeElement && document.activeElement.outerHTML.slice(0, 80));
    check(name + ': titled by its name', [...host.querySelectorAll('.page-title')].some((t) => t.textContent.trim() === name), text().slice(0, 120));
    await press(back(), 'Back from ' + name);
    check(name + ': back returns to the hub', JSON.stringify(hubNames()) === JSON.stringify(ORDER), JSON.stringify(hubNames()));
    check(name + ': focus returns to its row', document.activeElement === hubRow(name), document.activeElement && document.activeElement.outerHTML.slice(0, 80));
  }

  /* ---- focus after a mouse click shows no ring ------------------------ */
  await pointerPress(hubRow('Appearance'), 'Click Appearance');
  check('mouse: focus still lands on the back arrow', document.activeElement === back());
  check('mouse: but the back arrow shows no focus ring', !ringed(back()));
  await pointerPress(back(), 'Click back');
  check('mouse: focus returns to the row', document.activeElement === hubRow('Appearance'));
  check('mouse: and the row shows no focus ring', !ringed(hubRow('Appearance')));
  await press(hubRow('Appearance'), 'Keyboard Appearance');
  check('keyboard: the back arrow shows its focus ring', ringed(back()));
  await press(back(), 'Keyboard back');
  check('keyboard: the row shows its focus ring', ringed(hubRow('Appearance')));

  /* ---- General keeps the version line and Updates ---------------------- */
  await press(hubRow('General'), 'Open General');
  check('General shows the version', text().includes('v9.9.9'), text());
  check('General shows Updates', /update/i.test(text()), text());
  const currencyGroup = byLabel('Currency symbol');
  const symbols = currencyGroup ? [...currencyGroup.querySelectorAll('[role="radio"]')].map((b) => b.textContent.trim()) : [];
  check('General offers exactly $, £ and € as the currency', JSON.stringify(symbols) === JSON.stringify(['$', '£', '€']), JSON.stringify(symbols));
  await press(back(), 'Back');

  /* ---- Bank connection: its heading is not said twice ------------------ */
  await press(hubRow('Bank connection'), 'Open Bank connection');
  const heads = [...host.querySelectorAll('h2')].filter((h) => h.textContent.trim() === 'Bank connection' && h.offsetParent !== null);
  check('the bank page does not repeat its own title as a section', heads.length === 0, String(heads.length));
  await press(back(), 'Back');

  /* ---- dialogs still work from a category page ------------------------ */
  await press(hubRow('Household'), 'Open Household');
  await press(byLabel('Remove Kit'), 'Remove Kit');
  check('the remove-member dialog opens', dialog() && dialog().textContent.includes('Remove Kit?'), dialog() ? dialog().textContent : 'no dialog');
  const cancel = dialog() && [...dialog().querySelectorAll('button')].find((b) => /cancel/i.test(b.textContent));
  await press(cancel, 'Cancel');
  check('and closes', !dialog());
  check('staying on the Household page', !!byLabel('Member name'), text());

  /* ---- without the bank bridge, no Bank connection row ---------------- */
  r.unmount();
  r = await mount(false);
  check('Bank connection is not listed without the bridge', !hubRow('Bank connection') && hubNames().length === ORDER.length - 1, JSON.stringify(hubNames()));
  r.unmount();

  return results;
};
`;

/* The whole app shell (renderer/main.jsx, which mounts itself on #root), to
   prove that going to Settings from the sidebar or the menu always opens the
   hub. The fake bridge is set up in a module imported before main.jsx. */
const SHELL_API = /* js */ `
let menu = null;
window.api = {
  bootstrap: async () => ({
    settings: { currency: '£', theme: 'obsidian', autoBackup: 'off', lastBackup: null,
      members: [{ id: 'm1', name: 'Robin', color: '#2fbf87' }], accounts: [] },
    monthList: [{ id: 1, month: '2026-11' }],
    activeMonth: '2026-11',
  }),
  getMonth: async () => ({ month: '2026-11', incomes: [], groups: [] }),
  trends: async () => [],
  categories: async () => [],
  onMenuCommand: (cb) => { menu = cb; return () => { menu = null; }; },
};
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 10; i++) await tick(); };
window.__runShell = async () => {
  const results = [];
  const check = (name, cond, msg) => results.push({ name, ok: !!cond, msg: cond ? '' : (msg || '') });
  for (let i = 0; i < 50 && !document.querySelector('nav [aria-label="Settings"]'); i++) await settle();
  const nav = () => document.querySelector('nav [aria-label="Settings"]');
  const rows = () => document.querySelectorAll('[data-settings-category]').length;
  const row = (n) => document.querySelector('[data-settings-category="' + n + '"]');
  const back = () => document.querySelector('[aria-label="Back to Settings"]');
  check('shell: the sidebar has Settings', !!nav());
  if (!nav()) return results;
  nav().click(); await settle();
  check('shell: Settings opens on the hub', rows() > 0 && !back());
  if (row('General')) row('General').click(); await settle();
  check('shell: a category opens', rows() === 0 && !!back());
  nav().click(); await settle();
  check('shell: the sidebar Settings goes back to the hub', rows() > 0 && !back(), 'rows ' + rows());
  if (row('Appearance')) row('Appearance').click(); await settle();
  check('shell: another category opens', rows() === 0 && !!back());
  check('shell: the menu bridge is listening', !!menu);
  if (menu) menu('goSettings');
  await settle();
  check('shell: the Go > Settings menu command goes back to the hub', rows() > 0 && !back(), 'rows ' + rows());
  return results;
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
      // The Settings stylesheet is linked so the title check reads real
      // layout: a heading hidden by CSS would not count as repeated.
      `<!DOCTYPE html><html><head><link rel="stylesheet" href="${require('url').pathToFileURL(path.join(root, 'renderer/styles/settings.css')).href}"></head>` +
        '<body><div id="root"></div><script src="suite.js"></script></body></html>',
      'utf8'
    );

    fs.writeFileSync(path.join(outDir, 'shell-api.js'), SHELL_API, 'utf8');
    await esbuild.build({
      stdin: {
        contents: `import ${JSON.stringify(path.join(outDir, 'shell-api.js'))};\nimport ${JSON.stringify(path.join(root, 'renderer', 'main.jsx'))};`,
        resolveDir: root, loader: 'js', sourcefile: 'shell.js',
      },
      bundle: true,
      format: 'iife',
      platform: 'browser',
      target: 'chrome120',
      jsx: 'automatic',
      loader: { '.js': 'jsx' },
      define: { 'process.env.NODE_ENV': '"production"' },
      outfile: path.join(outDir, 'shell.js'),
    });
    fs.writeFileSync(
      path.join(outDir, 'shell.html'),
      '<!DOCTYPE html><html><body><div id="root"></div><script src="shell.js"></script></body></html>',
      'utf8'
    );

    win = new BrowserWindow({ show: false, webPreferences: { contextIsolation: false, sandbox: false } });
    const pageErrors = [];
    win.webContents.on('console-message', (...args) => {
      // Electron 41 passes an event object; older builds pass positional args.
      const e = args[0];
      const level = typeof e === 'object' && e ? e.level : args[1];
      const message = typeof e === 'object' && e ? e.message : args[2];
      if (level === 'error' || level === 3) pageErrors.push(message);
    });
    await win.loadFile(path.join(outDir, 'index.html'));
    // A page that doesn't have focus matches neither :focus nor
    // :focus-visible, so the focus-ring checks need the (hidden) page focused.
    win.webContents.focus();
    const results = await win.webContents.executeJavaScript('window.__runTests()');
    await win.loadFile(path.join(outDir, 'shell.html'));
    results.push(...await win.webContents.executeJavaScript('window.__runShell()'));

    assert(Array.isArray(results) && results.length > 0, 'the page suite returned nothing');
    const failed = results.filter((r) => !r.ok);
    for (const f of failed) console.error(`  FAIL ${f.name}${f.msg ? ` (${f.msg})` : ''}`);
    assert(failed.length === 0, `${failed.length}/${results.length} settings hub assertions failed`);
    assert(pageErrors.length === 0, `console errors in the renderer: ${pageErrors.join(' | ')}`);

    console.log(`SETTINGS_HUB_OK ${results.length} assertions`);
  } catch (err) {
    console.error('SETTINGS_HUB_FAIL', err && err.message ? err.message : err);
    code = 1;
  } finally {
    if (win && !win.isDestroyed()) win.destroy();
    fs.rmSync(outDir, { recursive: true, force: true });
    // app.exit, not process.exitCode + app.quit: quitting resets the code to 0,
    // which would let a failure here pass silently in the npm test chain.
    app.exit(code);
  }
});
