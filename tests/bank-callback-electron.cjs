/* ============================================================
   Guards the bank-connection loopback listener (main/bankCallback.ts): it
   takes the first request with the right `state`, and nothing else.

   Uses free ports and plain http requests; no bank, no network beyond
   127.0.0.1.

   Requires a prior `npm run build` (loads build/main/bankCallback.js).
   Run with:  npx electron tests/bank-callback-electron.cjs
   ============================================================ */
const { app } = require('electron');
const http = require('http');
const net = require('net');
const path = require('path');

app.disableHardwareAcceleration();

let checks = 0;
function eq(a, b, msg) {
  checks++;
  if (a !== b) throw new Error(`${msg}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
}

function get(port, urlPath, headers = {}, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: urlPath, method, headers }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c));
      res.on('end', () => resolve({ status: res.statusCode, body, headers: res.headers }));
    });
    req.on('error', reject);
    req.end();
  });
}

/** Starts a wait on a free port; resolves once it is listening. */
function start(mod, extra = {}) {
  return new Promise((resolve) => {
    const state = mod.newState();
    const promise = mod.waitForBankCallback({ state, port: 0, onListening: (port) => resolve({ state, port, promise }), ...extra });
    promise.catch(() => {}); // asserted by each test
  });
}

async function rejection(promise) {
  try { await promise; } catch (e) { return e; }
  throw new Error('expected a rejection');
}

function portIsFree(port) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
  });
}

app.whenReady().then(async () => {
  try {
    const mod = require(path.join(__dirname, '..', 'build', 'main', 'bankCallback.js'));

    // The constants the page and the Enable Banking registration depend on.
    eq(mod.LOOPBACK_PORT, 53682, 'loopback port');
    eq(mod.CALLBACK_PATH, '/callback', 'callback path');
    eq(mod.REDIRECT_URL, 'https://josesilva1997.github.io/zero-based-budget-app/callback/', 'registered redirect');
    eq(require('fs').readFileSync(path.join(__dirname, '..', 'site', 'callback', 'index.html'), 'utf8')
      .includes(`http://localhost:${mod.LOOPBACK_PORT}${mod.CALLBACK_PATH}`), true,
      'the Pages relay forwards to the same port and path');
    eq(mod.newState() === mod.newState(), false, 'state is fresh each time');
    eq(mod.newState().length >= 32, true, 'state is long enough to guess no');

    // A good redirect resolves with the code, answers the browser, and frees the port.
    {
      const { state, port, promise } = await start(mod);
      const res = await get(port, `/callback?code=abc123&state=${state}`, { Host: `localhost:${port}` });
      eq(res.status, 200, 'good redirect is answered');
      eq(res.body.includes('go back to House Budget'), true, 'the tab says what to do');
      eq(res.headers['cache-control'], 'no-store', 'answer is not cached');
      eq((await promise).code, 'abc123', 'the code comes through');
      await new Promise((r) => setTimeout(r, 50));
      eq(await portIsFree(port), true, 'the listener is gone after one login');
    }

    // Wrong or missing state: refused, and the real login still works afterwards.
    {
      const { state, port, promise } = await start(mod);
      const h = { Host: `127.0.0.1:${port}` };
      eq((await get(port, '/callback?code=evil&state=nope', h)).status, 400, 'wrong state is refused');
      eq((await get(port, '/callback?code=evil', h)).status, 400, 'missing state is refused');
      eq((await get(port, `/callback?code=good&state=${state}`, h)).status, 200, 'real login still accepted');
      eq((await promise).code, 'good', 'only the real code comes through');
    }

    // Other paths, methods and hosts are refused and do not end the wait.
    {
      const { state, port, promise } = await start(mod);
      eq((await get(port, `/other?code=x&state=${state}`, { Host: `localhost:${port}` })).status, 404, 'other path');
      eq((await get(port, `/callback?code=x&state=${state}`, { Host: `localhost:${port}` }, 'POST')).status, 404, 'POST');
      eq((await get(port, `/callback?code=x&state=${state}`, { Host: 'attacker.example' })).status, 400, 'rebinding host');
      eq((await get(port, `/callback?code=x&state=${state}`, { Host: `localhost:1` })).status, 400, 'wrong port in host');
      eq((await get(port, `/callback?code=ok&state=${state}`, { Host: `localhost:${port}` })).status, 200, 'then the real one');
      eq((await promise).code, 'ok', 'still waiting until a real request');
    }

    // The user says no at the bank.
    {
      const { state, port, promise } = await start(mod);
      const res = await get(port, `/callback?error=access_denied&state=${state}`, { Host: `localhost:${port}` });
      eq(res.status, 200, 'a denial is answered kindly');
      const err = await rejection(promise);
      eq(err.name, 'BankCallbackError', 'denial error type');
      eq(err.reason, 'denied', 'denial reason');
      eq(err.bankError, 'access_denied', 'the bank\'s own error is kept');
    }

    // A forged denial (wrong state) cannot cancel the login.
    {
      const { state, port, promise } = await start(mod);
      const h = { Host: `localhost:${port}` };
      eq((await get(port, '/callback?error=access_denied&state=nope', h)).status, 400, 'forged denial refused');
      eq((await get(port, `/callback?code=fine&state=${state}`, h)).status, 200, 'login unaffected');
      eq((await promise).code, 'fine', 'login completes');
    }

    // The right state but no code.
    {
      const { state, port, promise } = await start(mod);
      eq((await get(port, `/callback?state=${state}`, { Host: `localhost:${port}` })).status, 400, 'no code is a 400');
      eq((await rejection(promise)).reason, 'no-code', 'no-code reason');
    }

    // Timeout.
    {
      const { port, promise } = await start(mod, { timeoutMs: 80 });
      eq((await rejection(promise)).reason, 'timeout', 'times out');
      await new Promise((r) => setTimeout(r, 50));
      eq(await portIsFree(port), true, 'port freed after timeout');
    }

    // Cancel with an AbortSignal, before and during the wait.
    {
      const ac = new AbortController();
      const { port, promise } = await start(mod, { signal: ac.signal });
      ac.abort();
      eq((await rejection(promise)).reason, 'cancelled', 'cancelled while waiting');
      await new Promise((r) => setTimeout(r, 50));
      eq(await portIsFree(port), true, 'port freed after cancel');
      const pre = new AbortController();
      pre.abort();
      eq((await rejection(mod.waitForBankCallback({ state: 'x', port: 0, signal: pre.signal }))).reason,
        'cancelled', 'already-aborted signal');
    }

    // Port taken by something else.
    {
      const blocker = net.createServer();
      await new Promise((r) => blocker.listen(0, '127.0.0.1', r));
      const taken = blocker.address().port;
      const err = await rejection(mod.waitForBankCallback({ state: 'x', port: taken }));
      eq(err.reason, 'port-in-use', 'port in use is named');
      eq(err.message.includes(String(taken)), true, 'message names the port');
      await new Promise((r) => blocker.close(r));
    }

    console.log(`BANK_CALLBACK_OK ${checks} assertions`);
    app.exit(0);
  } catch (err) {
    console.error('BANK_CALLBACK_FAILED\n', err);
    app.exit(1);
  }
});
