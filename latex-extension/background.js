// background.js — service worker: what a click on the toolbar icon opens.
// By default the converter floats in its own window (popup.html?window), which can
// be moved and resized. Right-click the icon to untick "Open as a
// floating window" and get the popup attached to the toolbar instead.

const WINDOW_PAGE = 'popup.html?window';
const WINDOW_DEF = { width: 1000, height: 760 };

async function applyOpenMode() {
  const { floatingWindow = true } = await chrome.storage.local.get('floatingWindow');
  await chrome.action.setPopup({ popup: floatingWindow ? '' : 'popup.html' });   // '' = onClicked fires
  return floatingWindow;
}

// Bring the converter's window to the front, or open it where it was last time.
async function openWindow() {
  const [open] = await chrome.runtime.getContexts({ contextTypes: ['TAB'], documentUrls: [chrome.runtime.getURL(WINDOW_PAGE)] });
  if (open) return void await chrome.windows.update(open.windowId, { state: 'normal', focused: true });
  const { windowBounds } = await chrome.storage.local.get('windowBounds');
  const { left, top, ...size } = { ...WINDOW_DEF, ...windowBounds };
  const options = { url: chrome.runtime.getURL(WINDOW_PAGE), type: 'popup', focused: true, ...size };
  try { await chrome.windows.create(Number.isFinite(left) && Number.isFinite(top) ? { ...options, left, top } : options); }
  catch (_) { await chrome.windows.create({ ...options, ...WINDOW_DEF }); }   // that spot is off-screen now
}
let opening = null;   // a double click opens one window
const openWindowOnce = () => (opening ||= openWindow().finally(() => { opening = null; }));

chrome.runtime.onInstalled.addListener(async () => {
  const checked = await applyOpenMode();
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({ id: 'floatingWindow', type: 'checkbox', title: 'Open as a floating window', contexts: ['action'], checked });
});
chrome.runtime.onStartup.addListener(applyOpenMode);
applyOpenMode();

chrome.contextMenus.onClicked.addListener(async info => {
  if (info.menuItemId !== 'floatingWindow') return;
  await chrome.storage.local.set({ floatingWindow: info.checked });
  await applyOpenMode();
});
chrome.action.onClicked.addListener(openWindowOnce);
// ⧉ in the toolbar popup.
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type !== 'openWindow') return;
  openWindowOnce().then(() => reply({ ok: true }), err => reply({ error: err.message }));
  return true;
});
