/* ============================================================
   Browser preview: the real renderer on http://localhost:5178, for working on
   UI in a browser (Impeccable's live mode, dev tools, another window size).

     npm run preview                 (port 5178, or HB_PREVIEW_PORT)
     npm run preview:mine            (a copy of the dev app's budget)

   This is an Electron process with no window. It registers the app's own IPC
   handlers, but collects them instead of handing them to ipcMain, and serves
   them over HTTP. In the page, the real preload runs on a small stand-in for
   'electron' (preview/electron-shim.js). So screens, SQL and window.api are
   all the app's own, and there is no fake API to keep in step.

   DATA. Every start deletes .preview/data and writes an invented budget
   (preview/sample-data.cjs). userData points there before anything opens a
   database, so neither the installed app's data nor the dev app's is
   reachable. Changes made in the page last until the next start.
   With --dev-data it starts from a snapshot of the dev app's database
   instead, read without writing to it, so the dev app can stay open. Only the
   database is copied: no bank keys and no backup settings. The copy is real
   figures: it stays in .preview/ (gitignored) until the next start.

   ACCESS. It listens on 127.0.0.1 only and refuses any request whose Host or
   Origin is not its own, so another website open in the browser can't call
   it. Channels that leave the sandbox (BLOCKED) answer with an error.

   A renderer save shows up in the page by itself (preview/client.js). Main,
   preload and database changes need a restart, as with `npm run dev`.

   Nothing here ships: build.files in package.json lists neither scripts/ nor
   .preview/.
   ============================================================ */
const { app, ipcMain } = require('electron');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { pathToFileURL } = require('url');

const root = path.join(__dirname, '..');
const outDir = path.join(root, '.preview', 'www');
const dataDir = path.join(root, '.preview', 'data');
const port = Number(process.env.HB_PREVIEW_PORT) || 5178;

/* They open native windows or arbitrary file paths, reach the network, or
   need the app's own window. */
const BLOCKED = new Set([
  'backup:preview', 'backup:restore', 'cloud:choose', 'data:revealFolder',
  'debug:screenshot', 'debug:reveal',
  'updater:check', 'updater:download', 'updater:install',
  'bank-sync:saveKey', 'bank-sync:refresh', 'bank-sync:fetch',
]);

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.map': 'application/json',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

const HTML = `<!DOCTYPE html>
<html lang="en" data-theme="slate">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>House Budget (preview)</title>
  <link rel="icon" href="data:," />
  <link rel="stylesheet" href="app.css" />
</head>
<body>
  <div id="root"></div>
  <script src="preview-client.js"></script>
  <script src="app.js"></script>
</body>
</html>
`;

app.disableHardwareAcceleration();
fs.rmSync(dataDir, { recursive: true, force: true });
fs.mkdirSync(dataDir, { recursive: true });
const devDb = path.join(app.getPath('appData'), 'House Budget Dev', 'data', 'budget.sqlite');
const useDevData = process.argv.includes('--dev-data');
app.setPath('userData', dataDir);
// Launched as `electron scripts/preview.cjs`, Electron takes scripts/ for the
// app folder; main/paths.ts looks for database/*.sql under it.
app.getAppPath = () => root;

const handlers = new Map();
const pages = new Set(); // open /changes streams
/* Requests wait for the first build and the sample budget, so a page opened
   the moment the port answers still loads whole. */
let markReady;
const ready = new Promise((resolve) => { markReady = resolve; });

function send(res, status, type, body) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}

async function runIpc(req, res) {
  let body = '';
  req.setEncoding('utf8');
  for await (const chunk of req) body += chunk;
  const { channel, payload } = JSON.parse(body);
  const handler = handlers.get(channel);
  if (!handler) return send(res, 404, 'text/plain', `no channel "${channel}"`);
  const result = BLOCKED.has(channel)
    ? { error: "This isn't available in the browser preview." }
    : await handler({}, payload);
  send(res, 200, 'application/json', JSON.stringify(result));
}

function serveFile(pathname, res) {
  const file = path.join(outDir, pathname === '/' ? 'index.html' : decodeURIComponent(pathname));
  if (!file.startsWith(outDir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    return send(res, 404, 'text/plain', 'not found');
  }
  send(res, 200, TYPES[path.extname(file)] ?? 'application/octet-stream', fs.readFileSync(file));
}

const hosts = [`localhost:${port}`, `127.0.0.1:${port}`];
const origins = hosts.map((h) => `http://${h}`);

const server = http.createServer(async (req, res) => {
  try {
    const { origin, host } = req.headers;
    if (!hosts.includes(host) || (origin && !origins.includes(origin))) {
      return send(res, 403, 'text/plain', 'this preview only answers its own page');
    }
    await ready;
    const { pathname } = new URL(req.url, origins[0]);
    if (pathname === '/ipc' && req.method === 'POST') {
      // A cross-site form can't send this type, whatever it does to Origin.
      if (req.headers['content-type'] !== 'application/json') return send(res, 415, 'text/plain', 'JSON only');
      return await runIpc(req, res);
    }
    if (pathname === '/changes') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
      res.write('\n');
      pages.add(res);
      req.on('close', () => pages.delete(res));
      return undefined;
    }
    return serveFile(pathname, res);
  } catch (err) {
    console.error('[preview]', err);
    if (!res.headersSent) send(res, 500, 'text/plain', err.message);
    return undefined;
  }
});

app.whenReady().then(async () => {
  // Taken first, so a second preview stops here with a plain message.
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });

  ipcMain.handle = (channel, handler) => { handlers.set(channel, handler); };
  const built = (...p) => require(path.join(root, 'build', ...p));
  built('main', 'ipc', 'index.js').registerIpcHandlers();
  if (useDevData) {
    if (!fs.existsSync(devDb)) throw new Error(`The dev app has no budget yet (${devDb}). Run npm run dev first.`);
    const copy = path.join(dataDir, 'data', 'budget.sqlite');
    fs.mkdirSync(path.dirname(copy), { recursive: true });
    const source = new (require('better-sqlite3'))(devDb, { readonly: true });
    await source.backup(copy);
    source.close();
    built('main', 'db.js').initDb();
  } else {
    require('./preview/sample-data.cjs').seed(built('main', 'db.js').initDb(), root);
  }

  const { default: esbuild } = await import('esbuild');
  await esbuild.build({
    entryPoints: [path.join(__dirname, 'preview', 'client.js')],
    alias: { electron: path.join(__dirname, 'preview', 'electron-shim.js') },
    bundle: true, format: 'iife', platform: 'browser', target: 'chrome120',
    outfile: path.join(outDir, 'preview-client.js'),
  });

  const { buildRenderer } = await import(pathToFileURL(path.join(__dirname, 'build-renderer.mjs')).href);
  // nodeEnv production leaves out the floating debug button, whose tools need
  // the app window, so the page looks like the shipped app.
  let onFirstBuild;
  const firstBuild = new Promise((resolve) => { onFirstBuild = resolve; });
  await buildRenderer({
    dev: true, watch: true, nodeEnv: 'production', outDir, html: HTML,
    onChange: (kind) => {
      onFirstBuild();
      pages.forEach((res) => res.write(`data: ${kind}\n\n`));
    },
  });
  await firstBuild;
  markReady();
  console.log(`[preview] ready: http://localhost:${port}`);
}).catch((err) => {
  console.error(err.code === 'EADDRINUSE'
    ? `[preview] port ${port} is in use. Is a preview already running? HB_PREVIEW_PORT picks another.`
    : err);
  app.exit(1);
});
