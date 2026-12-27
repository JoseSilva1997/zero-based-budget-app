/* Stands in for 'electron' when preload/index.ts is bundled for a browser
   (scripts/preview.cjs), so the preview runs the real preload and window.api
   cannot drift from it. invoke() posts to the preview server, which runs the
   app's real IPC handler. Nothing is pushed from the server, so on() only
   keeps the listener for emit(), which client.js uses to send menu commands. */
const listeners = new Map();

export const ipcRenderer = {
  async invoke(channel, payload) {
    const res = await fetch('/ipc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel, payload }),
    });
    if (!res.ok) throw new Error(`Preview server: ${res.status} ${await res.text()}`);
    return res.json();
  },
  on(channel, listener) {
    if (!listeners.has(channel)) listeners.set(channel, new Set());
    listeners.get(channel).add(listener);
  },
  off(channel, listener) {
    listeners.get(channel)?.delete(listener);
  },
};

export const emit = (channel, ...args) =>
  listeners.get(channel)?.forEach((listener) => listener({}, ...args));

export const contextBridge = {
  exposeInMainWorld(name, value) { window[name] = value; },
};

export const webUtils = { getPathForFile: () => '' };
