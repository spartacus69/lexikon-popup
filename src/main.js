const { app, BrowserWindow, Tray, Menu, globalShortcut, ipcMain, screen, nativeImage, nativeTheme, shell, dialog } = require('electron');
const path = require('path');
const store = require('./store');
const gemini = require('./gemini');
const { getSelectedText } = require('./selection');
const mousehook = require('./mousehook');
const keyhook = require('./keyhook');
const tts = require('./tts');

const ASSETS = path.join(__dirname, '..', 'assets');
const POPUP_W = 440;
const POPUP_H = 560;

let tray = null;
let popup = null;
let registeredHotkey = null;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showPopup('', { centered: true }));
}

app.setAppUserModelId('ch.alejandro.lexikonpopup');
// Allow reading aloud without a click first (the popup speaks on its own).
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

function createPopup() {
  popup = new BrowserWindow({
    width: POPUP_W,
    height: POPUP_H,
    show: false,
    frame: false,
    resizable: true,
    minWidth: 340,
    minHeight: 260,
    alwaysOnTop: true,
    skipTaskbar: true,
    transparent: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1b1d22' : '#e9e1d1',
    icon: path.join(ASSETS, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      autoplayPolicy: 'no-user-gesture-required',
      backgroundThrottling: false,
    },
  });
  popup.setAlwaysOnTop(true, 'pop-up-menu');
  popup.on('moved', () => { if (!popup.__fitting) popup.__userMoved = true; });
  popup.loadFile(path.join(__dirname, '..', 'renderer', 'popup.html'));
  // Auto-hide only a quick lookup opened with the hotkey, never the settings,
  // notebook or a window opened from the tray, and not in the first moment
  // after showing (Windows sometimes fires a stray blur right after show).
  popup.on('blur', () => {
    if (!store.getConfig().closeOnBlur) return;
    if (popup.__pinned || popup.webContents.isDevToolsOpened()) return;
    if (popup.__mode !== 'hotkey' || popup.__view !== 'lookup') return;
    if (Date.now() - (popup.__shownAt || 0) < 800) return;
    popup.hide();
  });
  popup.on('hide', () => popup.webContents.send('hidden'));
  popup.on('close', (e) => {
    if (!app.__quitting) { e.preventDefault(); popup.hide(); }
  });
}

// ---------- placement & sizing (multi-monitor aware) ----------
// The popup always opens on the monitor where the mouse is, and is kept
// fully inside that monitor's work area (taskbar excluded) when it grows.
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function layout(anchor, w, h, wa) {
  let x, y;
  if (anchor) {
    // beside the mouse: right/below if it fits, otherwise flip left/up
    x = anchor.x + 12;
    y = anchor.y + 18;
    if (x + w > wa.x + wa.width - 8) x = anchor.x - w - 12;
    if (y + h > wa.y + wa.height - 8) y = wa.y + wa.height - h - 8;
  } else {
    x = wa.x + (wa.width - w) / 2;
    y = wa.y + (wa.height - h) / 3;
  }
  x = clamp(x, wa.x + 8, wa.x + wa.width - w - 8);
  y = clamp(y, wa.y + 8, wa.y + wa.height - h - 8);
  return { x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) };
}

// Top-right corner of the monitor's work area, a small margin from the edges.
function cornerLayout(w, h, wa) {
  const m = 16;
  return {
    x: Math.round(wa.x + wa.width - w - m),
    y: Math.round(wa.y + m),
    width: Math.round(w),
    height: Math.round(Math.min(h, wa.height - 2 * m)),
  };
}

function placePopup(centered) {
  const pt = screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(pt);
  popup.__display = display.id;
  // "corner": a lookup opens at the top right of the monitor you're working on;
  // "inplace": next to the mouse, i.e. next to the text you picked.
  popup.__corner = !centered && store.getConfig().popupPosition === 'corner';
  popup.__anchor = centered || popup.__corner ? null : pt;
  if (popup.__corner) {
    popup.__fitting = true;
    setTimeout(() => { popup.__fitting = false; }, 200);
    const wa = display.workArea;
    popup.setBounds(cornerLayout(Math.min(POPUP_W, wa.width - 32), Math.min(320, wa.height - 32), wa));
    return;
  }
  popup.__fitting = true;
  setTimeout(() => { popup.__fitting = false; }, 200);
  const wa = display.workArea;
  popup.setBounds(layout(popup.__anchor, Math.min(POPUP_W, wa.width - 16), Math.min(320, wa.height - 16), wa));
}

function workAreaOfPopup() {
  const d = screen.getAllDisplays().find((x) => x.id === popup.__display) || screen.getDisplayMatching(popup.getBounds());
  return d.workArea;
}

// The page asks for a size that fits its content; we cap it to the monitor.
ipcMain.handle('popup:fit', (_e, { width, height }) => {
  if (!popup || !popup.isVisible()) return null;
  const wa = workAreaOfPopup();
  const b = popup.getBounds();
  const w = width ? clamp(width, 340, Math.floor(wa.width * 0.9)) : b.width;
  const h = height ? clamp(height, 200, Math.floor(wa.height * 0.88)) : b.height;
  if (w === b.width && h === b.height) return { width: w, height: h };
  if (popup.__corner && !popup.__userMoved) {
    // grow leftwards and downwards from the top-right corner
    const next = cornerLayout(w, h, wa);
    popup.__fitting = true;
    popup.setBounds(next);
    setTimeout(() => { popup.__fitting = false; }, 150);
    return { width: next.width, height: next.height };
  }
  // keep a window the user dragged where they put it; otherwise re-anchor
  const anchor = popup.__userMoved ? { x: b.x - 12, y: b.y - 18 } : popup.__anchor;
  const next = popup.__userMoved || popup.__anchor
    ? layout(anchor, w, h, wa)
    : layout(null, w, h, wa);
  popup.__fitting = true;
  popup.setBounds(next);
  setTimeout(() => { popup.__fitting = false; }, 150);
  return { width: next.width, height: next.height };
});

function showPopup(word, { centered = false, view = 'lookup', mode = 'manual' } = {}) {
  if (!popup) createPopup();
  popup.__mode = mode;
  popup.__view = view;
  popup.__shownAt = Date.now();
  popup.__userMoved = false;
  placePopup(centered);
  const send = () => popup.webContents.send('open', { word, view });
  if (popup.webContents.isLoading()) popup.webContents.once('did-finish-load', send);
  else send();
  popup.show();
  popup.moveTop();
  popup.focus();
  popup.webContents.focus();
}

let busy = false;
// source: 'mouse' (Ctrl+double-click), 'keys' (Ctrl+1 1) or undefined (extra shortcut)
async function onHotkey(source) {
  if (busy) return;
  busy = true;
  const ctrlHeld = source === 'mouse' || source === 'keys';
  try {
    // Triggered inside the popup itself: use its own selection, no clipboard trip.
    if (ctrlHeld && popup && popup.isFocused()) {
      const w = (await popup.webContents.executeJavaScript('String(window.getSelection())')).trim();
      if (w) showPopup(w, { mode: 'hotkey' });
      return;
    }
    const word = await getSelectedText({ fromMouse: ctrlHeld });
    if (source === 'mouse' && !word) return; // a Ctrl+double-click on nothing: stay out of the way
    showPopup(word, { mode: 'hotkey' });
  } finally {
    busy = false;
  }
}

function applyMouseTrigger(cfg) {
  if (cfg.ctrlDoubleClick && !mousehook.isRunning()) mousehook.start(() => onHotkey('mouse'));
  if (!cfg.ctrlDoubleClick && mousehook.isRunning()) mousehook.stop();
  if (cfg.ctrlOneOne && !keyhook.isRunning()) keyhook.start(() => onHotkey('keys'));
  if (!cfg.ctrlOneOne && keyhook.isRunning()) keyhook.stop();
}

function triggerLabel(cfg) {
  const parts = [];
  if (cfg.ctrlDoubleClick) parts.push('Ctrl+double-click');
  if (cfg.ctrlOneOne) parts.push('Ctrl+1 1');
  if (cfg.hotkey) parts.push(cfg.hotkey.replace(/Control/g, 'Ctrl'));
  return parts.join(' / ') || 'no trigger set';
}

function registerHotkey(accel) {
  if (registeredHotkey) globalShortcut.unregister(registeredHotkey);
  registeredHotkey = null;
  if (!accel) return true;
  try {
    if (globalShortcut.register(accel, () => onHotkey())) {
      registeredHotkey = accel;
      return true;
    }
  } catch { /* invalid accelerator */ }
  return false;
}

function buildTrayMenu() {
  const cfg = store.getConfig();
  return Menu.buildFromTemplate([
    { label: `Look up: ${triggerLabel(cfg)}`, enabled: false },
    { label: 'Open Lexikon popup', click: () => showPopup('', { centered: true }) },
    { label: 'Notebook', click: () => showPopup('', { centered: true, view: 'notebook' }) },
    { type: 'separator' },
    { label: 'Settings…', click: () => showPopup('', { centered: true, view: 'settings' }) },
    {
      label: 'Start with Windows',
      type: 'checkbox',
      checked: app.getLoginItemSettings().openAtLogin,
      click: (item) => {
        app.setLoginItemSettings({ openAtLogin: item.checked });
        store.setConfig({ launchAtLogin: item.checked });
      },
    },
    { label: 'Open data folder', click: () => shell.openPath(store.dir()) },
    { type: 'separator' },
    { label: 'Quit', click: () => { app.__quitting = true; app.quit(); } },
  ]);
}

function refreshTray() {
  if (tray) tray.setContextMenu(buildTrayMenu());
}

// ---------- IPC ----------
ipcMain.handle('config:get', () => {
  const cfg = store.getConfig();
  return { ...cfg, apiKey: cfg.apiKey ? '••••' + cfg.apiKey.slice(-4) : '', hasKey: !!cfg.apiKey, hotkeyOk: !cfg.hotkey || registeredHotkey === cfg.hotkey, mouseOk: !cfg.ctrlDoubleClick || mousehook.isRunning(), keysOk: !cfg.ctrlOneOne || keyhook.isRunning(), triggerLabel: triggerLabel(cfg) };
});

ipcMain.handle('config:set', async (_e, patch) => {
  const clean = { ...patch };
  if (clean.apiKey !== undefined && (clean.apiKey === '' || clean.apiKey.startsWith('••••'))) delete clean.apiKey;
  if (clean.apiKey) {
    try {
      await gemini.testKey(clean.apiKey.trim());
      clean.apiKey = clean.apiKey.trim();
    } catch (e) {
      return { ok: false, error: `That key didn't work: ${e.message}` };
    }
  }
  const before = store.getConfig();
  const cfg = store.setConfig(clean);
  gemini.resetModels();
  applyMouseTrigger(cfg);
  let hotkeyOk = !cfg.hotkey || registeredHotkey === cfg.hotkey;
  if (cfg.hotkey !== before.hotkey || !hotkeyOk) {
    hotkeyOk = registerHotkey(cfg.hotkey);
    if (!hotkeyOk) registerHotkey(before.hotkey);
  }
  refreshTray();
  return { ok: true, hotkeyOk };
});

function cacheLang(cfg) {
  return `${cfg.sourceLanguage}>${cfg.translateInto.join(',')}`;
}

ipcMain.handle('lookup:quick', async (_e, { word, context }) => {
  const cfg = store.getConfig();
  const hit = store.getCached(word, cacheLang(cfg), 'quick');
  if (hit) return { ok: true, entry: hit, cached: true };
  try {
    const { json, model } = await gemini.quickLookup(word, context, cfg);
    json.model = model;
    store.putCached(word, cacheLang(cfg), 'quick', json);
    if (json.lemma && json.lemma.toLowerCase() !== word.toLowerCase()) store.putCached(json.lemma, cacheLang(cfg), 'quick', json);
    return { ok: true, entry: json };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('tts:speak', async (_e, { text, language, voice }) => {
  const cfg = store.getConfig();
  try {
    const { wav, cached } = await tts.synthesize(text, language, voice || cfg.voiceName || 'Kore');
    return { ok: true, audio: new Uint8Array(wav), cached: !!cached };
  } catch (e) {
    return { ok: false, error: e.message, status: e.status };
  }
});

ipcMain.handle('lookup:translate', async (_e, { text }) => {
  const cfg = store.getConfig();
  const lang = `${cfg.sourceLanguage}>${cfg.sentenceTranslateInto.join(',')}`;
  const hit = store.getCached(text, lang, 'trans');
  if (hit) return { ok: true, entry: hit, cached: true };
  try {
    const { json, model } = await gemini.translate(text, cfg);
    json.model = model;
    store.putCached(text, lang, 'trans', json);
    return { ok: true, entry: json };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('lookup:family', async (_e, { lemma }) => {
  const cfg = store.getConfig();
  const hit = store.getCached(lemma, 'de', 'family2');
  if (hit) return { ok: true, entry: hit, cached: true };
  try {
    const { json, model } = await gemini.verbFamily(lemma, cfg);
    json.model = model;
    store.putCached(lemma, 'de', 'family2', json);
    // the same family serves every verb of it: cache under the base verb too
    if (json.base) store.putCached(json.base, 'de', 'family2', json);
    for (const v of json.family || []) if (v.verb) store.putCached(v.verb, 'de', 'family2', json);
    return { ok: true, entry: json };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('lookup:full', async (_e, { word, quick, context }) => {
  const cfg = store.getConfig();
  const key = quick?.lemma || word;
  const hit = store.getCached(key, cacheLang(cfg), 'full');
  if (hit) return { ok: true, entry: hit, cached: true };
  try {
    const { json, model } = await gemini.fullLookup(word, quick, context, cfg);
    json.model = model;
    store.putCached(key, cacheLang(cfg), 'full', json);
    return { ok: true, entry: json };
  } catch (e) {
    return { ok: false, error: e.message };
  }
});

ipcMain.handle('notebook:get', () => store.getNotebook());
ipcMain.handle('notebook:add', (_e, item) => store.addToNotebook(item));
ipcMain.handle('notebook:remove', (_e, lemma) => store.removeFromNotebook(lemma));
ipcMain.handle('notebook:export', async () => {
  const nb = store.getNotebook();
  const { filePath, canceled } = await dialog.showSaveDialog(popup, {
    title: 'Export notebook',
    defaultPath: 'lexikon-notebook.csv',
    filters: [{ name: 'CSV', extensions: ['csv'] }],
  });
  if (canceled || !filePath) return false;
  const esc = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const rows = [['lemma', 'language', 'partOfSpeech', 'gender', 'plural', 'meaning', 'translations', 'savedAt']]
    .concat(nb.map((x) => [x.lemma, x.language, x.partOfSpeech, x.gender, x.plural, x.short,
      Object.entries(x.translations || {}).map(([k, v]) => `${k}: ${v}`).join(' | '), x.savedAt]));
  require('fs').writeFileSync(filePath, '﻿' + rows.map((r) => r.map(esc).join(';')).join('\r\n'), 'utf8');
  return true;
});

ipcMain.on('popup:hide', () => popup && popup.hide());
ipcMain.on('popup:view', (_e, view) => { if (popup) popup.__view = view; });
ipcMain.on('popup:pin', (_e, pinned) => { if (popup) popup.__pinned = !!pinned; });
ipcMain.on('open:external', (_e, url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); });

// ---------- start ----------
app.whenReady().then(() => {
  tray = new Tray(nativeImage.createFromPath(path.join(ASSETS, 'tray.png')));
  tray.setToolTip('Lexikon Popup');
  tray.on('click', () => showPopup('', { centered: true }));
  createPopup();

  // v0.1.x → 0.2: Ctrl+double-click replaces the Ctrl+Alt+L default.
  const raw = store.getConfig();
  if (raw.configVersion !== 2) {
    store.setConfig({ configVersion: 2, ctrlDoubleClick: true, hotkey: raw.hotkey === 'Control+Alt+L' ? '' : raw.hotkey });
  }
  const cfg = store.getConfig();
  const ok = registerHotkey(cfg.hotkey);
  applyMouseTrigger(cfg);
  refreshTray();

  if (!cfg.apiKey) {
    showPopup('', { centered: true, view: 'settings' });
  } else if (!ok) {
    showPopup('', { centered: true, view: 'settings' });
  } else {
    tray.displayBalloon?.({
      title: 'Lexikon Popup is running',
      content: `Look up any word on screen: ${triggerLabel(cfg)}.`,
      iconType: 'info',
    });
  }
});

app.on('window-all-closed', (e) => e.preventDefault()); // keep running in the tray
app.on('will-quit', () => { globalShortcut.unregisterAll(); mousehook.stop(); keyhook.stop(); });
