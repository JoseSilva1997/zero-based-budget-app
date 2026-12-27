/* ============================================================
   Renderer build (esbuild).

   The renderer is plain React written as ES modules. esbuild bundles it,
   starting from renderer/main.jsx and following the import graph, into a
   single self-contained renderer/dist/app.js (production React, no in-browser
   Babel, no CDN, works offline). It also emits dist/index.html and dist/app.css
   with the dist/styles/ folder that app.css imports,
   and copies the bundled IBM Plex fonts, plus their OFL.txt licence, into
   dist/fonts. The licence has to travel with the binaries (SIL OFL 1.1
   section 2), and build.files in package.json only ships renderer/dist/**,
   so it has to actually land there rather than stay behind in assets/fonts.
   No CDN, works offline: now true of the whole renderer, not just the JS
   bundle.

   Usage:
     node scripts/build-renderer.mjs            one-off production build (minified)
     node scripts/build-renderer.mjs --dev      one-off dev build (sourcemaps, unminified)
     node scripts/build-renderer.mjs --watch    dev build that rebuilds on every save

   It also exports buildRenderer() so the dev runner (scripts/dev.mjs) and the
   browser preview (scripts/preview.cjs) can drive the watch build in-process.
   The preview passes its own outDir, page and environment, and an onChange
   callback that tells it what to refresh.
   ============================================================ */
import esbuild from 'esbuild';
import { mkdirSync, copyFileSync, writeFileSync, readdirSync, existsSync, watch } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const rendererDir = join(root, 'renderer');
const distDir = join(rendererDir, 'dist');

/* data-theme is set here as well as in main.jsx so the first paint, before
   React mounts, is already the default theme rather than an unstyled board.
   main.jsx overwrites the attribute with the persisted choice; keep this value
   in step with DEFAULT_THEME_ID in renderer/lib/theme.js. */
const HTML = `<!DOCTYPE html>
<html lang="en" data-theme="slate">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>House Budget</title>
  <link rel="stylesheet" href="app.css" />
</head>
<body>
  <div id="root"></div>
  <script src="app.js"></script>
</body>
</html>
`;

/** Copy the static assets (CSS + HTML shell + bundled fonts) into outDir. */
function writeStatics(outDir, html) {
  /* app.css is a manifest of @imports now, so the folder it points at has to
     travel with it. The browser resolves each @import against app.css's own
     location, so dist/styles/ has to mirror renderer/styles/ exactly - and
     tokens.css's font url()s are ../fonts/, relative to itself. */
  copyFileSync(join(rendererDir, 'app.css'), join(outDir, 'app.css'));
  const styleSrc = join(rendererDir, 'styles');
  const styleOut = join(outDir, 'styles');
  mkdirSync(styleOut, { recursive: true });
  for (const f of readdirSync(styleSrc).filter((n) => n.endsWith('.css'))) {
    copyFileSync(join(styleSrc, f), join(styleOut, f));
  }
  writeFileSync(join(outDir, 'index.html'), html, 'utf8');
  const fontSrc = join(root, 'assets', 'fonts');
  const fontOut = join(outDir, 'fonts');
  mkdirSync(fontOut, { recursive: true });
  for (const f of readdirSync(fontSrc).filter((n) => n.endsWith('.woff2') || n.endsWith('.txt'))) {
    copyFileSync(join(fontSrc, f), join(fontOut, f));
  }
}

/* Keep the stylesheets in dist in step with the source while watching.
   esbuild only watches the JS import graph, and the stylesheets are copied
   rather than bundled, so without this a stylesheet edit never reaches dist
   (and so never reaches the app). Directories are watched rather than files
   because editors save by replacing the file, which drops a watch bound to the
   old inode. In renderer/ everything but app.css is filtered out, dist
   included, so the copy cannot re-trigger itself; in renderer/styles/ every
   .css file counts. Only the file that changed is copied, not the full
   writeStatics(): rewriting index.html and the fonts would touch mtimes the
   app's hot reload is watching, costing a reload per save. */
function watchCss(outDir, onChange) {
  const timers = new Map();
  const mirror = (dir, wanted) => {
    watch(dir, (_event, filename) => {
      if (!filename || !wanted(filename)) return;
      const from = join(dir, filename);
      clearTimeout(timers.get(from));
      timers.set(from, setTimeout(() => {
        // An editor's temporary or a deleted file is gone by now.
        if (!existsSync(from)) return;
        const name = relative(rendererDir, from);
        copyFileSync(from, join(outDir, name));
        console.log(`[renderer] ${name} -> ${relative(root, outDir)}`);
        onChange?.('css');
      }, 50));
    });
  };
  mirror(rendererDir, (n) => n === 'app.css');
  mirror(join(rendererDir, 'styles'), (n) => n.endsWith('.css'));
}

/**
 * Build the renderer bundle.
 * @param {{ dev?: boolean, watch?: boolean, outDir?: string, html?: string,
 *   nodeEnv?: 'development' | 'production', onChange?: (kind: 'js' | 'css') => void }} opts
 *   onChange fires after each good rebuild while watching, the first included.
 * @returns {Promise<import('esbuild').BuildContext|void>} the watch context when watching
 */
export async function buildRenderer({
  dev = false, watch = false, outDir = distDir, html = HTML,
  nodeEnv = dev ? 'development' : 'production', onChange,
} = {}) {
  mkdirSync(outDir, { recursive: true });

  /** @type {import('esbuild').BuildOptions} */
  const options = {
    entryPoints: [join(rendererDir, 'main.jsx')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'chrome120', // Electron 41 ships Chromium >= 134
    jsx: 'automatic', // auto-injects react/jsx-runtime; files don't import React for JSX
    minify: !dev,
    sourcemap: dev,
    define: { 'process.env.NODE_ENV': JSON.stringify(nodeEnv) },
    legalComments: 'none',
    outfile: join(outDir, 'app.js'),
  };

  if (watch) {
    if (onChange) {
      options.plugins = [{
        name: 'on-change',
        setup: (build) => build.onEnd((result) => { if (!result.errors.length) onChange('js'); }),
      }];
    }
    const ctx = await esbuild.context(options);
    writeStatics(outDir, html);
    await ctx.watch();
    watchCss(outDir, onChange);
    console.log(`[renderer] watching for changes -> ${outDir}`);
    return ctx;
  }

  await esbuild.build(options);
  writeStatics(outDir, html);
  console.log(`[renderer] bundled (${dev ? 'dev' : 'production'}) -> ${outDir}`);
}

// Run as a CLI when invoked directly (not when imported by dev.mjs).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const watch = process.argv.includes('--watch');
  const dev = watch || process.argv.includes('--dev');
  await buildRenderer({ dev, watch });
}
