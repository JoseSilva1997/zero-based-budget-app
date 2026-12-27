/* The browser half of the preview (scripts/preview.cjs): loads the real
   preload, then keeps the page in step with the source.

   A stylesheet save swaps the stylesheet in place. A .jsx save reloads the
   page, and the screen, side panel, Settings page and scroll position are
   put back afterwards, so an edit does not send you back to the Dashboard.
   Anything else held in React state (a half-typed field, an open menu) is
   lost on that reload. */
import '../../preload/index.ts';
import { emit } from 'electron';

const KEY = 'hb.preview.place';
const GO = { Dashboard: 'goDashboard', 'Month Budget': 'goBudget', History: 'goHistory', Settings: 'goSettings' };
const PANELS = { 'Add spend': 'addSpend', Income: 'addIncome', 'Upload transactions': 'importTransactions' };

const command = (name) => emit('menu:command', name);

/** Resolves to the first element matching `selector`, or null after 5s. */
function appears(selector) {
  return new Promise((resolve) => {
    const started = Date.now();
    const look = () => {
      const el = document.querySelector(selector);
      if (el || Date.now() - started > 5000) resolve(el);
      else setTimeout(look, 30);
    };
    look();
  });
}

function savePlace() {
  const label = (selector) => document.querySelector(selector)?.getAttribute('aria-label') ?? null;
  sessionStorage.setItem(KEY, JSON.stringify({
    tab: label('.nav-item.active'),
    panel: label('.sheet'),
    settingsPage: document.querySelector('.settings-page-head .page-title')?.textContent ?? null,
    scroll: document.querySelector('.main')?.scrollTop ?? 0,
  }));
}

async function restorePlace() {
  const place = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
  sessionStorage.removeItem(KEY);
  if (!place || !(await appears('.nav-item'))) return;
  if (GO[place.tab]) command(GO[place.tab]);
  if (PANELS[place.panel]) command(PANELS[place.panel]);
  else if (place.panel === 'Wallet') (await appears('.wallet-btn'))?.click();
  if (place.settingsPage) (await appears(`[data-settings-category="${place.settingsPage}"]`))?.click();
  // The screen reads its data after mounting, so the height arrives late.
  const main = document.querySelector('.main');
  for (let i = 0; i < 20 && main.scrollTop < place.scroll; i++) {
    main.scrollTop = place.scroll;
    await new Promise((r) => setTimeout(r, 50));
  }
}

function refreshCss() {
  const old = document.querySelector('link[rel="stylesheet"][href^="app.css"]');
  const next = old.cloneNode();
  next.href = `app.css?t=${Date.now()}`;
  next.onload = () => old.remove();
  old.after(next);
}

const changes = new EventSource('/changes');
// A second open means the preview restarted, with a new sample budget.
let opened = false;
changes.onopen = () => { if (opened) location.reload(); opened = true; };
changes.onmessage = (e) => {
  if (e.data === 'css') refreshCss();
  else location.reload();
};

// Any reload, not only ours: Impeccable's live mode reloads the page too.
window.addEventListener('beforeunload', savePlace);
void restorePlace();
