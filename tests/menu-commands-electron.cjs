/* ============================================================
   Menu commands in the app shell.

   Mounts the whole renderer (renderer/main.jsx) in a hidden BrowserWindow
   against a fake window.api whose onMenuCommand hands the test the shell's
   handler, then posts the commands the File menu sends. What it holds the
   shell to:

     - Add Spend… (addSpend), Add Income… (addIncome) and Import…
       (importTransactions) each open their panel on Month Budget from
       another tab, one panel at a time;
     - the Add spend panel says "Add spend" throughout: its title, its
       submit, "Recently added" over the list, and no "log" anywhere;
     - leaving Month Budget closes whichever panel was open;
     - without the import bridge, Import… does nothing.

   esbuild compiles the JSX (the same bundler the app ships with).

   Run with:  npx electron tests/menu-commands-electron.cjs
   ============================================================ */
const { app, BrowserWindow } = require('electron');
const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

app.disableHardwareAcceleration();

const root = path.join(__dirname, '..');
const outDir = path.join(app.getPath('temp'), 'house-budget-menu-commands-test');

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

/* The fake bridge, imported before main.jsx. "?noimport" in the page's URL
   leaves the import methods out, as a build without them would. An invented
   household: one group, one item, two entries. */
const SHELL_API = /* js */ `
let menu = null;
const withImport = !location.search.includes('noimport');
const month = {
  month: '2026-11', incomes: [],
  groups: [{ id: 10, name: 'Food', isSavings: false, collapsed: false, kind: 'spend',
    items: [{ id: 500, category_id: 7, name: 'Groceries', allocated: 300, account: null, actuals: [
      { id: 3, amount: 10, name: 'Bakery', note: '', date: '11/05', spent_on: '2026-11-05', kind: 'spend', refundOf: null, returns: [] },
      { id: 7, amount: 20, name: 'Corner shop', note: '', date: '11/09', spent_on: '2026-11-09', kind: 'spend', refundOf: null, returns: [] },
    ] }] }],
};
window.api = {
  bootstrap: async () => ({
    settings: { currency: '£', theme: 'slate', autoBackup: 'off', lastBackup: null,
      members: [{ id: 'm1', name: 'Robin', color: '#2fbf87' }], accounts: [] },
    monthList: [{ id: 1, month: '2026-11' }],
    activeMonth: '2026-11',
  }),
  getMonth: async () => month,
  trends: async () => [],
  categories: async () => [],
  entrySuggestions: async () => [],
  onMenuCommand: (cb) => { menu = cb; return () => { menu = null; }; },
  ...(withImport ? {
    importReview: async () => ({ batch: null, accounts: [] }),
    importHistory: async () => [],
    banks: async () => [],
  } : {}),
};
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 10; i++) await tick(); };
window.__run = async () => {
  const results = [];
  const check = (name, cond, msg) => results.push({ name, ok: !!cond, msg: cond ? '' : (msg || '') });
  for (let i = 0; i < 50 && !document.querySelector('nav [aria-label="Dashboard"]'); i++) await settle();
  const current = () => { const b = document.querySelector('nav [aria-current="page"]'); return b && b.getAttribute('aria-label'); };
  const sheets = () => [...document.querySelectorAll('[role="dialog"]')].map((d) => d.getAttribute('aria-label'));
  const send = async (command) => { if (menu) menu(command); await settle(); };
  check('the menu bridge is listening', !!menu);
  if (!menu) return results;
  check('the app opens on the Dashboard', current() === 'Dashboard', current());

  if (!withImport) {
    await send('importTransactions');
    check('without the import bridge, Import… stays on the Dashboard', current() === 'Dashboard', current());
    check('and opens nothing', sheets().length === 0, JSON.stringify(sheets()));
    return results;
  }

  await send('addIncome');
  check('Add Income… goes to Month Budget', current() === 'Month Budget', current());
  check('and opens the Income panel', JSON.stringify(sheets()) === '["Income"]', JSON.stringify(sheets()));

  await send('goDashboard');
  check('leaving Month Budget closes the panel', current() === 'Dashboard' && sheets().length === 0, JSON.stringify(sheets()));

  await send('importTransactions');
  check('Import… goes to Month Budget', current() === 'Month Budget', current());
  check('and opens the upload panel', JSON.stringify(sheets()) === '["Upload transactions"]', JSON.stringify(sheets()));

  await send('goDashboard');
  await send('addSpend');
  check('Add Spend… goes to Month Budget', current() === 'Month Budget', current());
  check('and opens the Add spend panel', JSON.stringify(sheets()) === '["Add spend"]', JSON.stringify(sheets()));
  const panel = document.querySelector('[role="dialog"][aria-label="Add spend"]');
  if (panel) {
    const submit = panel.querySelector('.qe-log-btn');
    check('its submit reads "Add spend"', submit && submit.textContent.trim() === 'Add spend', submit && submit.textContent);
    const head = panel.querySelector('.qe-recent-head');
    check('its list is "Recently added"', head && head.textContent === 'Recently added', head && head.textContent);
    const words = [panel.textContent, ...[...panel.querySelectorAll('[aria-label],[title],[placeholder]')]
      .flatMap((el) => [el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('placeholder')])].join(' | ');
    check('nothing in the panel says log, logged or quick entry', !/\\blog(s|ged)?\\b|quick entry/i.test(words), words);
  }

  await send('addIncome');
  check('a second panel command swaps the panel rather than stacking it', JSON.stringify(sheets()) === '["Income"]', JSON.stringify(sheets()));

  const addSpendBtn = document.querySelector('.kpi-add[aria-label="Add spend"]');
  const words = addSpendBtn ? addSpendBtn.title : '';
  check('the Add spend button\\'s tooltip does not say log', !!addSpendBtn && !/\\blog/i.test(words), words);
  return results;
};
`;

app.whenReady().then(async () => {
  let win = null;
  let code = 0;
  try {
    fs.mkdirSync(outDir, { recursive: true });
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
    await win.loadFile(path.join(outDir, 'shell.html'));
    const results = await win.webContents.executeJavaScript('window.__run()');
    await win.loadFile(path.join(outDir, 'shell.html'), { search: 'noimport' });
    results.push(...await win.webContents.executeJavaScript('window.__run()'));

    assert(Array.isArray(results) && results.length > 0, 'the page suite returned nothing');
    const failed = results.filter((r) => !r.ok);
    for (const f of failed) console.error(`  FAIL ${f.name}${f.msg ? ` (${f.msg})` : ''}`);
    assert(failed.length === 0, `${failed.length}/${results.length} menu command assertions failed`);
    assert(pageErrors.length === 0, `console errors in the renderer: ${pageErrors.join(' | ')}`);

    console.log(`MENU_COMMANDS_OK ${results.length} assertions`);
  } catch (err) {
    console.error('MENU_COMMANDS_FAIL', err && err.message ? err.message : err);
    code = 1;
  } finally {
    if (win && !win.isDestroyed()) win.destroy();
    fs.rmSync(outDir, { recursive: true, force: true });
    // app.exit, not process.exitCode + app.quit: quitting resets the code to 0,
    // which would let a failure here pass silently in the npm test chain.
    app.exit(code);
  }
});
