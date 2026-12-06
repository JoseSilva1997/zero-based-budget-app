/* ============================================================
   Add group renderer test.

   Mounts the real AddGroupControl in the Allocations heading, in the app's
   real stylesheet and font, in a hidden BrowserWindow. What it holds the
   control to:

     - the closed "+ Add group" button and the open field's "Add group"
       button are the same height, and the heading row does not change
       height when the field opens;
     - the open field is a combobox that lists the global groups this month
       has not adopted, filters them as you type, moves through them with
       the arrow keys, adopts the highlighted one on Enter or a click, and
       closes on Escape;
     - a name that is not on the list is added as typed.

   The store is stubbed: the control reads only unadoptedGroups from it.

   Run with:  npx electron tests/add-group-electron.cjs
   ============================================================ */
const { app, BrowserWindow } = require('electron');
const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

app.disableHardwareAcceleration();

const root = path.join(__dirname, '..');
const outDir = path.join(app.getPath('temp'), 'house-budget-add-group-test');

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

// The global groups the open month has not adopted (invented names). One
// function for every render, as the real store's useCallback is.
const STORE_STUB = `
const unadoptedGroups = async () => [
  { id: 11, name: 'Garden', icon: null, iconColor: null, kind: 'spend' },
  { id: 12, name: 'Rainy day', icon: null, iconColor: null, kind: 'savings' },
  { id: 13, name: 'Travel', icon: null, iconColor: null, kind: 'spend' },
];
const store = { unadoptedGroups };
export const useStore = () => store;`;

const PAGE_SUITE = /* js */ `
import { createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { Section } from './renderer/ui/index.js';
import { AddGroupControl } from './renderer/MonthGroups.jsx';

const results = [];
const check = (name, cond, msg) => results.push({ name, ok: !!cond, msg: cond ? '' : (msg || '') });
// Timers, not animation frames: a hidden window may stop painting frames.
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 10)); };

const sent = [];
const dispatch = async (action) => { sent.push(action); return { ok: true }; };

const host = () => document.getElementById('root');
const heading = () => host().querySelector('.section-head');
const field = () => host().querySelector('input[role="combobox"]');
const list = () => host().querySelector('[role="listbox"]');
const names = () => (list() ? [...list().querySelectorAll('[role="option"]')].map((o) => o.textContent.trim()) : []);
const addBtn = () => [...host().querySelectorAll('button')].find((b) => /Add group/.test(b.textContent));
const height = (el) => el.getBoundingClientRect().height;
const key = (k) => field().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
// React tracks the field's value itself, so set it through the native setter.
const type = (text) => {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  set.call(field(), text);
  field().dispatchEvent(new Event('input', { bubbles: true }));
};

window.__runTests = async () => {
  const stalled = new Promise((_, reject) => setTimeout(() => reject(new Error('stalled after ' + results.length + ' checks')), 20000));
  try { await Promise.race([suite(), stalled]); } catch (err) { check('the suite ran to the end', false, String(err && err.stack || err)); }
  return results;
};

async function suite() {
  await document.fonts.load('600 12px "Plus Jakarta Sans"');
  flushSync(() => createRoot(host()).render(
    h(Section, { title: 'Allocations', className: 'allocations-head' }, h(AddGroupControl, { month: '2026-12', dispatch }))
  ));
  await document.fonts.ready;
  await settle();

  /* Closed, then open: the button and the row keep their height. */
  const closed = addBtn();
  check('closed, the control is an Add group button', closed && !field(), host().innerHTML);
  const closedBtn = height(closed);
  const closedRow = height(heading());
  closed.click();
  await settle();
  check('opening shows the name field', !!field());
  const openBtn = addBtn();
  check('the open field has its own Add group button', !!openBtn);
  check('the Add group button keeps its height when the field opens', Math.abs(height(openBtn) - closedBtn) < 0.5,
    'closed ' + closedBtn + 'px, open ' + height(openBtn) + 'px');
  check('the heading row keeps its height when the field opens', Math.abs(height(heading()) - closedRow) < 0.5,
    'closed ' + closedRow + 'px, open ' + height(heading()) + 'px');

  /* A combobox listing the groups this month has not adopted. */
  const f = field();
  check('the field is a combobox with a list', f.getAttribute('aria-autocomplete') === 'list' && !!f.getAttribute('aria-controls'));
  check('the list is a listbox the field controls', list() && list().id === f.getAttribute('aria-controls'));
  check('it lists every group this month has not adopted', JSON.stringify(names()) === JSON.stringify(['Garden', 'Rainy day', 'Travel']), JSON.stringify(names()));
  check('the field says the list is open', f.getAttribute('aria-expanded') === 'true');

  /* Typing filters it. */
  type('ra');
  await settle();
  check('typing filters the list', JSON.stringify(names()) === JSON.stringify(['Rainy day', 'Travel']), JSON.stringify(names()));
  type('rain');
  await settle();
  check('and narrows it', JSON.stringify(names()) === JSON.stringify(['Rainy day']), JSON.stringify(names()));

  /* Arrow keys and Enter adopt the highlighted group. */
  key('ArrowDown');
  await settle();
  const active = field().getAttribute('aria-activedescendant');
  check('ArrowDown highlights the first match', !!active && document.getElementById(active) && document.getElementById(active).textContent.trim() === 'Rainy day',
    String(active));
  check('the highlighted option is selected', document.getElementById(active) && document.getElementById(active).getAttribute('aria-selected') === 'true');
  key('Enter');
  await settle();
  check('Enter adopts the highlighted group', JSON.stringify(sent) === JSON.stringify([{ type: 'addGroup', month: '2026-12', name: 'Rainy day' }]), JSON.stringify(sent));
  check('and the field closes', !field());

  /* A click on an option adopts it too. */
  addBtn().click();
  await settle();
  type('gar');
  await settle();
  const garden = list().querySelector('[role="option"]');
  garden.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  garden.click();
  await settle();
  check('a click adopts the group', sent.length === 2 && sent[1].name === 'Garden', JSON.stringify(sent));

  /* A name not on the list is added as typed. */
  addBtn().click();
  await settle();
  type('Pets');
  await settle();
  check('no group matches a new name', names().length === 0 && field().getAttribute('aria-expanded') === 'false', JSON.stringify(names()));
  key('Enter');
  await settle();
  check('Enter adds the typed name', sent.length === 3 && sent[2].name === 'Pets', JSON.stringify(sent));

  /* Escape closes the list, then the field, adding nothing. */
  addBtn().click();
  await settle();
  check('the list is open again', names().length === 3, JSON.stringify(names()));
  key('Escape');
  await settle();
  check('Escape closes the list first', !!field() && !list() && field().getAttribute('aria-expanded') === 'false');
  key('ArrowDown');
  await settle();
  check('ArrowDown opens it again', names().length === 3, JSON.stringify(names()));
  key('Escape');
  await settle();
  key('Escape');
  await settle();
  check('a second Escape closes the field', !field());
  check('and adds nothing', sent.length === 3, JSON.stringify(sent));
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
      plugins: [{
        name: 'store-stub',
        setup(b) {
          b.onResolve({ filter: /\/store\.jsx$/ }, () => ({ path: 'store', namespace: 'store-stub' }));
          b.onLoad({ filter: /.*/, namespace: 'store-stub' }, () => ({ contents: STORE_STUB, loader: 'js' }));
        },
      }],
    });
    // The stylesheet laid out as the app ships it: app.css beside styles/,
    // and the fonts where tokens.css's ../fonts/ url()s look.
    fs.copyFileSync(path.join(root, 'renderer/app.css'), path.join(outDir, 'app.css'));
    fs.cpSync(path.join(root, 'renderer/styles'), path.join(outDir, 'styles'), { recursive: true });
    fs.cpSync(path.join(root, 'assets/fonts'), path.join(outDir, 'fonts'), { recursive: true });
    fs.writeFileSync(
      path.join(outDir, 'index.html'),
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
    assert(failed.length === 0, `${failed.length}/${results.length} Add group assertions failed`);
    assert(pageErrors.length === 0, `console errors in the renderer: ${pageErrors.join(' | ')}`);

    console.log(`ADD_GROUP_OK ${results.length} assertions`);
  } catch (err) {
    console.error('ADD_GROUP_FAIL', err && err.message ? err.message : err);
    code = 1;
  } finally {
    if (win && !win.isDestroyed()) win.destroy();
    fs.rmSync(outDir, { recursive: true, force: true });
    // app.exit, not process.exitCode + app.quit: quitting resets the code to 0,
    // which would let a failure here pass silently in the npm test chain.
    app.exit(code);
  }
});
