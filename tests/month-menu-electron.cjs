/* ============================================================
   The month's "…" menu beside the month switcher.

   Delete month used to be a labelled button in the top bar's right-hand
   group, and its width was what pushed the bar onto two rows. It now lives
   behind a small "…" button after the From/To dates. These checks pin what
   that has to keep:

     - the button only exists while the month can be deleted;
     - it is a real menu button: aria-haspopup="menu", aria-expanded, a
       role="menu" with role="menuitem", opened by click or ArrowDown with
       focus on the item, closed by Escape (focus back on the button) or a
       click outside;
     - the one item, "Delete <Mon YYYY>…", opens the same confirmation as
       before, and only confirming it deletes;
     - the item is drawn in the failure ramp (--breach-ink, and --breach-soft
       under focus), louder than the app's quiet grey trash icons.

   The real JSX is bundled with esbuild and mounted in a hidden window with
   app.css loaded, same pattern as tests/bar-electron.cjs.

   Run with:  npx electron tests/month-menu-electron.cjs
   ============================================================ */
const { app, BrowserWindow } = require('electron');
const esbuild = require('esbuild');
const fs = require('fs');
const os = require('os');
const path = require('path');

app.disableHardwareAcceleration();
const root = path.join(__dirname, '..');
const outDir = path.join(os.tmpdir(), `house-budget-month-menu-test-${process.pid}`);

/* app.css is a manifest of @imports; followed here by hand, as in
   tokens-electron.cjs. The @font-face rules point at files relative to the
   stylesheet and would only fail to load from the temp folder. */
function readCss(file) {
  return fs
    .readFileSync(file, 'utf8')
    .replace(/@import\s+"([^"]+)";/g, (_m, rel) => readCss(path.join(path.dirname(file), rel)));
}

const PAGE_SUITE = /* js */ `
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { MonthMoreMenu } from './renderer/MonthMenu.jsx';

const out = [];
const check = (name, cond, msg) => out.push({ name, ok: !!cond, msg: cond ? '' : (msg || '') });
const tick = () => new Promise((r) => setTimeout(r, 30));

const mount = (props) => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const r = createRoot(host);
  flushSync(() => r.render(createElement(MonthMoreMenu, props)));
  return { host, unmount: () => { r.unmount(); host.remove(); } };
};
const key = (el, k) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
const trigger = (host) => host.querySelector('button[aria-label="More month actions"]');
const menu = () => document.querySelector('[role="menu"]');
const items = () => [...document.querySelectorAll('[role="menu"] [role="menuitem"]')];
const dialog = () => document.querySelector('[role="dialog"]');
// What a token resolves to, read off a probe so the comparison is colour to
// colour rather than against a literal.
const tokenColor = (token) => {
  const p = document.createElement('span');
  p.style.color = 'var(' + token + ')';
  document.body.appendChild(p);
  const v = getComputedStyle(p).color;
  p.remove();
  return v;
};

const label = { yr: '2026', mo: 'December' };

window.__runTests = async () => {
  // Not deletable: nothing at all is drawn, so the bar has no dead control.
  const none = mount({ label, canDelete: false, onDelete: () => {} });
  await tick();
  check('no trigger when the month cannot be deleted', !trigger(none.host), none.host.innerHTML);
  none.unmount();

  let deleted = 0;
  const m = mount({ label, canDelete: true, onDelete: () => { deleted += 1; } });
  await tick();
  const btn = trigger(m.host);
  check('trigger when the month can be deleted', !!btn, m.host.innerHTML);
  if (!btn) return out;
  check('trigger announces a menu', btn.getAttribute('aria-haspopup') === 'menu', btn.outerHTML);
  check('trigger starts collapsed', btn.getAttribute('aria-expanded') === 'false', btn.outerHTML);
  check('menu starts closed', !menu());

  // Click opens, focus lands on the one item.
  btn.click();
  await tick();
  check('click opens a role=menu', !!menu());
  check('trigger says expanded', btn.getAttribute('aria-expanded') === 'true', btn.outerHTML);
  check('one menu item', items().length === 1, String(items().length));
  const item = items()[0];
  check('item reads Delete Dec 2026…', item && item.textContent.trim() === 'Delete Dec 2026\\u2026', item && item.textContent);
  check('item takes focus on open', document.activeElement === item, document.activeElement && document.activeElement.outerHTML);

  // The red: label and glyph in --breach-ink, --breach-soft under hover/focus.
  if (item) {
    const ink = tokenColor('--breach-ink');
    check('item label is --breach-ink', getComputedStyle(item).color === ink, getComputedStyle(item).color + ' vs ' + ink);
    const svg = item.querySelector('svg');
    check('item carries a trash glyph in --breach-ink', !!svg && getComputedStyle(svg).color === ink, svg && getComputedStyle(svg).color);
    // Hover and keyboard focus cannot be produced by untrusted events in a
    // hidden window, so the rule is read off the loaded sheet instead.
    const fill = [...document.styleSheets].flatMap((s) => [...s.cssRules])
      .find((r) => r.selectorText && r.selectorText.includes('.move-menu-item.is-danger:hover')
        && r.selectorText.includes('.move-menu-item.is-danger:focus-visible'));
    check('hover and focus fill the item with --breach-soft',
      !!fill && fill.style.getPropertyValue('background').trim() === 'var(--breach-soft)', fill ? fill.cssText : 'no rule');
  }

  // Arrow keys stay on the one item rather than escaping the menu.
  key(item, 'ArrowDown');
  await tick();
  check('ArrowDown inside the menu keeps focus on the item', document.activeElement === items()[0]);

  // Escape closes and hands focus back.
  key(document.activeElement, 'Escape');
  await tick();
  check('Escape closes the menu', !menu());
  check('Escape returns focus to the trigger', document.activeElement === btn, document.activeElement && document.activeElement.outerHTML);
  check('trigger collapses again', btn.getAttribute('aria-expanded') === 'false');

  // ArrowDown on the trigger opens it with the item focused.
  btn.focus();
  key(btn, 'ArrowDown');
  await tick();
  check('ArrowDown on the trigger opens the menu', !!menu());
  check('ArrowDown focuses the item', document.activeElement === items()[0]);

  // A click anywhere else closes it.
  document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  await tick();
  check('a click outside closes the menu', !menu());

  // The item asks first; Cancel deletes nothing.
  btn.click();
  await tick();
  items()[0].click();
  await tick();
  check('picking the item closes the menu', !menu());
  check('picking the item opens the confirmation', !!dialog());
  check('the confirmation names the month', !!dialog() && dialog().textContent.includes('Delete December 2026?'), dialog() && dialog().textContent);
  check('nothing is deleted before confirming', deleted === 0);
  const cancel = dialog() && [...dialog().querySelectorAll('button')].find((b) => b.textContent.trim() === 'Cancel');
  cancel && cancel.click();
  await tick();
  check('Cancel closes the confirmation', !dialog());
  check('Cancel deletes nothing', deleted === 0);

  // Confirming deletes, once.
  btn.click();
  await tick();
  items()[0].click();
  await tick();
  const confirm = dialog() && [...dialog().querySelectorAll('button')].find((b) => b.textContent.trim() === 'Delete month');
  check('the confirmation has a Delete month button', !!confirm);
  confirm && confirm.click();
  await tick();
  check('confirming deletes the month', deleted === 1, String(deleted));
  check('confirming closes the dialog', !dialog());
  m.unmount();

  return out;
};
`;

app.whenReady().then(async () => {
  let results = [];
  let error = null;
  let win = null;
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
    const css = readCss(path.join(root, 'renderer', 'app.css')).replace(/@font-face\s*\{[^}]*\}/g, '');
    fs.writeFileSync(path.join(outDir, 'app.css'), css, 'utf8');
    fs.writeFileSync(
      path.join(outDir, 'index.html'),
      '<!DOCTYPE html><html data-theme="slate"><head><link rel="stylesheet" href="app.css"></head>' +
        '<body><script src="suite.js"></script></body></html>',
      'utf8'
    );
    win = new BrowserWindow({ show: false, webPreferences: { contextIsolation: false, sandbox: false } });
    const pageErrors = [];
    win.webContents.on('console-message', (...args) => {
      const e = args[0];
      const level = typeof e === 'object' && e ? e.level : args[1];
      const message = typeof e === 'object' && e ? e.message : args[2];
      if (level === 'error' || level === 3) pageErrors.push(message);
    });
    await win.loadFile(path.join(outDir, 'index.html'));
    results = await win.webContents.executeJavaScript('window.__runTests()');
    if (pageErrors.length) results.push({ name: 'no console errors in the renderer', ok: false, msg: pageErrors.join(' | ') });
  } catch (e) {
    error = e;
  } finally {
    if (win && !win.isDestroyed()) win.destroy();
    fs.rmSync(outDir, { recursive: true, force: true });
  }
  const failed = results.filter((x) => !x.ok);
  for (const f of failed) console.error(`FAIL  ${f.name}${f.msg ? ': ' + f.msg : ''}`);
  if (error) console.error(`FAIL  month menu suite threw: ${error.message}`);
  console.log(`${results.length - failed.length}/${results.length} month menu checks passed`);
  app.exit(failed.length === 0 && !error ? 0 : 1);
});
