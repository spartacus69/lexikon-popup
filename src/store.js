// Small JSON-file storage in the app's userData folder:
//   config.json   – API key, hotkey, languages, model choice
//   cache.json    – entries already looked up (instant on repeat)
//   notebook.json – words you saved with the ★ button
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const DEFAULTS = {
  apiKey: '',
  ctrlDoubleClick: true,             // Ctrl + double-click on a word
  ctrlOneOne: true,                // Ctrl + 1 1 on selected text (like DeepL's Ctrl+C+C)
  hotkey: '',                        // optional keyboard shortcut, e.g. Control+Alt+L
  sourceLanguage: 'auto',            // auto | German | French | English | Italian | Latin | Spanish
  translateInto: ['English', 'Spanish', 'German'],
  sentenceTranslateInto: ['German', 'English'],   // for selected sentences / passages
  quickModel: '',                    // empty = pick automatically
  fullModel: '',
  closeOnBlur: true,
  popupPosition: 'inplace',          // inplace (next to the selected text) | corner (top right of the monitor)
  autoSpeak: true,                   // read the word / original sentence aloud
  speakDefinition: false,            // …then also the short meaning above the translations
  speechRate: 0.9,
  voiceEngine: 'gemini',             // gemini (natural) | windows (built-in, offline)
  voiceName: 'Kore',                 // Gemini voice
  launchAtLogin: false,
};

function dir() {
  return app.getPath('userData');
}

function readJson(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir(), name), 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(name, data) {
  fs.mkdirSync(dir(), { recursive: true });
  const file = path.join(dir(), name);
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

// Picks up a key from the environment or a .env file next to the app
// (GEMINI_API_KEY or VITE_GEMINI_API_KEY, the name Vite apps like Lexikon use).
function keyFromEnv() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY;
  if (process.env.VITE_GEMINI_API_KEY) return process.env.VITE_GEMINI_API_KEY;
  const candidates = [
    path.join(process.cwd(), '.env'),
    path.join(path.dirname(process.execPath), '.env'),
    path.join(dir(), '.env'),
  ];
  for (const f of candidates) {
    try {
      const m = fs.readFileSync(f, 'utf8').match(/^\s*(?:VITE_)?GEMINI_API_KEY\s*=\s*["']?([^"'\r\n]+)/m);
      if (m) return m[1].trim();
    } catch { /* not there */ }
  }
  return '';
}

const store = {
  dir,
  getConfig() {
    const cfg = { ...DEFAULTS, ...readJson('config.json', {}) };
    if (!cfg.apiKey) cfg.apiKey = keyFromEnv();
    return cfg;
  },
  setConfig(patch) {
    const cfg = { ...DEFAULTS, ...readJson('config.json', {}), ...patch };
    writeJson('config.json', cfg);
    return store.getConfig();
  },

  _cache: null,
  cacheKey(word, lang, kind) {
    return `${kind}|${lang}|${word.trim().toLowerCase()}`;
  },
  getCached(word, lang, kind) {
    if (!store._cache) store._cache = readJson('cache.json', {});
    return store._cache[store.cacheKey(word, lang, kind)] || null;
  },
  putCached(word, lang, kind, entry) {
    if (!store._cache) store._cache = readJson('cache.json', {});
    store._cache[store.cacheKey(word, lang, kind)] = entry;
    // keep the cache from growing forever
    const keys = Object.keys(store._cache);
    if (keys.length > 3000) for (const k of keys.slice(0, keys.length - 3000)) delete store._cache[k];
    writeJson('cache.json', store._cache);
  },

  getNotebook() {
    return readJson('notebook.json', []);
  },
  addToNotebook(item) {
    const nb = store.getNotebook().filter((x) => x.lemma.toLowerCase() !== item.lemma.toLowerCase());
    nb.unshift({ ...item, savedAt: new Date().toISOString() });
    writeJson('notebook.json', nb);
    return nb;
  },
  removeFromNotebook(lemma) {
    const nb = store.getNotebook().filter((x) => x.lemma.toLowerCase() !== lemma.toLowerCase());
    writeJson('notebook.json', nb);
    return nb;
  },
};

module.exports = store;
