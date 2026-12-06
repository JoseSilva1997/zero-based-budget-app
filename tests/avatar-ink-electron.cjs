/* ============================================================
   Avatar initials: white or dark ink, by contrast.

   A member's colour is user data, and white on the lighter ones (green
   #2fbf87 at 2.35:1, pink #fb5e7e at 3.0:1) misses WCAG AA. inkForFill()
   keeps white where white reaches 4.5:1 and picks the dark --on-ink token
   otherwise; Avatar turns a "dark" answer into the .is-dark-ink class.

   The ratios here are computed by this file's own WCAG arithmetic, not by the
   function under test, and both inks are read from tokens.css, so a token
   edit that breaks a preset fails here.

   Run with:  npx electron tests/avatar-ink-electron.cjs
   ============================================================ */
const { app } = require('electron');
const esbuild = require('esbuild');
const fs = require('fs');
const path = require('path');

app.disableHardwareAcceleration();
const root = path.join(__dirname, '..');

const results = [];
function check(name, cond, msg) { results.push({ name, ok: !!cond, msg: cond ? '' : (msg || '') }); }

/* Linear sRGB channels of a #rrggbb literal or an oklch(L C H) value, the two
   forms tokens.css writes its inks in. oklch goes through OKLab (Ottosson's
   matrices), clamped to the sRGB gamut as the renderer would draw it. */
function linearRgb(value) {
  const hex = value.match(/^#([0-9a-fA-F]{6})$/);
  if (hex) {
    return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  }
  const ok = value.match(/^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)$/);
  if (!ok) throw new Error(`cannot read colour ${value}`);
  const [L, C, H] = ok.slice(1).map(Number);
  const a = C * Math.cos((H * Math.PI) / 180), b = C * Math.sin((H * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
  ].map((c) => Math.min(1, Math.max(0, c)));
}
/* WCAG 2.x relative luminance and contrast ratio. */
function luminance(value) {
  const [r, g, b] = linearRgb(value);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/* The two inks as the stylesheet actually declares them. */
const tokens = fs.readFileSync(path.join(root, 'renderer', 'styles', 'tokens.css'), 'utf8');
function token(name) {
  const m = tokens.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6}|oklch\\([^)]*\\))\\s*;`));
  if (!m) throw new Error(`--${name} is neither #rrggbb nor oklch() in tokens.css; update this test's reader`);
  return m[1];
}
const LIGHT = token('on-accent');
const DARK = token('on-ink');

app.whenReady().then(async () => {
  const entry = `
    export { inkForFill, MEMBER_COLORS } from ${JSON.stringify(path.join(root, 'renderer', 'lib', 'color.js'))};
    export { Avatar } from ${JSON.stringify(path.join(root, 'renderer', 'ui', 'readouts.jsx'))};
    export { createElement } from 'react';
    export { renderToStaticMarkup } from 'react-dom/server';
  `;
  const built = await esbuild.build({
    stdin: { contents: entry, resolveDir: root, loader: 'js' },
    bundle: true, format: 'cjs', write: false, platform: 'node', jsx: 'automatic',
    loader: { '.jsx': 'jsx' },
  });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', built.outputFiles[0].text)(mod, mod.exports, require);
  const { inkForFill, MEMBER_COLORS, Avatar, createElement, renderToStaticMarkup } = mod.exports;

  check('the member palette is exported for Settings and this test', Array.isArray(MEMBER_COLORS) && MEMBER_COLORS.length >= 6,
    `MEMBER_COLORS = ${JSON.stringify(MEMBER_COLORS)}`);

  /* Every preset the app offers, the two measured failures, and two darker
     invented fills that white does clear. */
  check(`dark ink ${DARK} reads as a dark slate`, luminance(DARK) < 0.02, `luminance ${luminance(DARK).toFixed(4)}`);
  const DARK_FILLS = ['#2b4a8a', '#5a2a6e'];
  const fills = [...new Set([...(MEMBER_COLORS || []), '#2fbf87', '#fb5e7e', ...DARK_FILLS])];
  for (const fill of fills) {
    const ink = inkForFill(fill);
    const inkHex = ink === 'light' ? LIGHT : ink === 'dark' ? DARK : null;
    const ratio = inkHex ? contrast(fill, inkHex) : 0;
    check(`${fill}: chosen ink (${ink}) reaches 4.5:1`, ratio >= 4.5, `ratio ${ratio.toFixed(2)}:1`);
    const whiteOk = contrast(fill, LIGHT) >= 4.5;
    check(`${fill}: white is kept exactly where white passes`, (ink === 'light') === whiteOk,
      `white ${contrast(fill, LIGHT).toFixed(2)}:1, chose ${ink}`);
  }
  check('green #2fbf87 takes dark ink', inkForFill('#2fbf87') === 'dark');
  check('pink #fb5e7e takes dark ink', inkForFill('#fb5e7e') === 'dark');
  check('upper-case hex reads the same', inkForFill('#2FBF87') === 'dark' && inkForFill('#2B4A8A') === 'light');
  for (const fill of DARK_FILLS) check(`darker ${fill} keeps white`, inkForFill(fill) === 'light');

  /* The component: the class is what turns the decision into a colour. */
  const render = (member) => renderToStaticMarkup(createElement(Avatar, { member, size: 24 }));
  const classOf = (html) => (html.match(/class="([^"]*)"/) || [])[1] || '';
  const green = classOf(render({ name: 'Alex', color: '#2fbf87' }));
  const pink = classOf(render({ name: 'Sam', color: '#fb5e7e' }));
  const deep = classOf(render({ name: 'Robin', color: '#2b4a8a' }));
  const none = classOf(render({ name: 'Kim' }));
  check('Avatar on green carries is-dark-ink', green.split(' ').includes('is-dark-ink'), `class="${green}"`);
  check('Avatar on pink carries is-dark-ink', pink.split(' ').includes('is-dark-ink'), `class="${pink}"`);
  check('Avatar on a darker fill stays white', deep === 'avatar', `class="${deep}"`);
  // No colour falls back to the --muted fill, a mid grey white cannot clear.
  check('Avatar with no colour carries is-dark-ink', none.split(' ').includes('is-dark-ink'), `class="${none}"`);

  /* The stylesheet: the class must resolve to the token, and the base ink must
     be a token too rather than a literal. */
  const shell = fs.readFileSync(path.join(root, 'renderer', 'styles', 'shell.css'), 'utf8');
  check('.avatar.is-dark-ink sets color: var(--on-ink)',
    /\.avatar\.is-dark-ink\s*\{[^}]*color:\s*var\(--on-ink\)/.test(shell));
  check('.avatar draws white through var(--on-accent), not a literal',
    /\.avatar\s*\{[^}]*color:\s*var\(--on-accent\)/.test(shell));

  const failed = results.filter((x) => !x.ok);
  for (const f of failed) console.error(`FAIL  ${f.name}${f.msg ? ': ' + f.msg : ''}`);
  console.log(`${results.length - failed.length}/${results.length} avatar ink checks passed`);
  app.exit(failed.length === 0 ? 0 : 1);
}).catch((e) => {
  console.error(`FAIL  avatar ink suite threw: ${e && e.stack || e}`);
  app.exit(1);
});
