const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

const CODES = { German: 'DE', English: 'EN', Spanish: 'ES', French: 'FR', Italian: 'IT', Latin: 'LA', Swedish: 'SV', Portuguese: 'PT' };
const code = (lang) => CODES[lang] || lang.slice(0, 2).toUpperCase();

let current = { word: '', quick: null, full: null, seq: 0 };
let cfg = null;

function triggerText(c) {
  const t = [];
  if (c.ctrlDoubleClick) t.push('Ctrl+Doppelklick');
  if (c.ctrlOneOne) t.push('Ctrl+1 1');
  if (c.hotkey) t.push(c.hotkey.replace(/Control/g, 'Ctrl'));
  return t.join(' / ') || '—';
}

// ---------- read aloud (Windows voices via speechSynthesis) ----------
// Picks the best installed voice for the language. Latin has no Windows
// voice, so it is read with an Italian one (close to church pronunciation).
const LANG_TAGS = {
  german: ['de-DE', 'de-CH', 'de-AT', 'de'], english: ['en-GB', 'en-US', 'en'], french: ['fr-FR', 'fr-CH', 'fr'],
  italian: ['it-IT', 'it'], spanish: ['es-ES', 'es-MX', 'es'], swedish: ['sv-SE', 'sv'],
  latin: ['la', 'it-IT', 'it'], portuguese: ['pt-PT', 'pt-BR', 'pt'],
};
let voices = [];
function loadVoices() { voices = window.speechSynthesis ? speechSynthesis.getVoices() : []; }
if (window.speechSynthesis) { loadVoices(); speechSynthesis.onvoiceschanged = loadVoices; }

function langKey(name) {
  const n = (name || '').toLowerCase();
  if (/deutsch|german/.test(n)) return 'german';
  if (/englisch|english/.test(n)) return 'english';
  if (/fran[cz]|french/.test(n)) return 'french';
  if (/ital/.test(n)) return 'italian';
  if (/span|espa/.test(n)) return 'spanish';
  if (/swed|schwed|svensk/.test(n)) return 'swedish';
  if (/lat/.test(n)) return 'latin';
  if (/portug/.test(n)) return 'portuguese';
  return '';
}

function pickVoice(language) {
  const tags = LANG_TAGS[langKey(language)];
  if (!tags || !voices.length) return null;
  const score = (v) => (/natural|neural|online/i.test(v.name) ? 2 : 0) + (v.localService ? 1 : 0);
  for (const tag of tags) {
    const t = tag.toLowerCase();
    const hits = voices.filter((v) => v.lang.toLowerCase() === t || v.lang.toLowerCase().startsWith(t + '-') || (t.length === 2 && v.lang.toLowerCase().startsWith(t)));
    if (hits.length) return hits.sort((a, b) => score(b) - score(a))[0];
  }
  return null;
}

let speakingBtn = null;
let audio = null;
let speakSeq = 0;
let speakQueue = [];      // items waiting to be read after the current one
let speakBusy = false;

function stopSpeaking() {
  speakSeq++;
  speakQueue = [];
  speakBusy = false;
  if (window.speechSynthesis) speechSynthesis.cancel();
  if (audio) { audio.pause(); URL.revokeObjectURL(audio.src); audio = null; }
  if (speakingBtn) speakingBtn.classList.remove('on', 'loading');
  speakingBtn = null;
}

// Read one text now (stops whatever is playing).
function speak(text, language, btn, opts = {}) {
  stopSpeaking();
  speakQueue = [{ text, language, btn, opts }];
  playNext();
}

// Read a text after the current one has finished (or now, if nothing plays).
function speakAfter(text, language, btn) {
  if (!text) return;
  speakQueue.push({ text, language, btn });
  if (!speakBusy) playNext();
}

function finishItem(my, btn) {
  if (my !== speakSeq) return;
  if (btn) btn.classList.remove('on', 'loading');
  if (speakingBtn === btn) speakingBtn = null;
  if (audio) { URL.revokeObjectURL(audio.src); audio = null; }
  speakBusy = false;
  playNext();
}

// Natural voice (Gemini) first; Windows voice if that is off or fails.
async function playNext() {
  const item = speakQueue.shift();
  if (!item || !item.text) { speakBusy = false; return; }
  const { text, language, btn } = item;
  const opts = item.opts || {};
  const engine = opts.engine || cfg?.voiceEngine || 'gemini';
  const voiceName = opts.voice || cfg?.voiceName || 'Kore';
  const rate = opts.rate || cfg?.speechRate || 0.9;
  speakBusy = true;
  const my = speakSeq;
  speakingBtn = btn || null;
  if (engine === 'gemini' && cfg?.hasKey) {
    if (btn) { btn.classList.add('loading'); btn.classList.remove('none'); }
    const r = await window.lex.tts(text, language || '', voiceName);
    if (my !== speakSeq) return; // stopped or replaced meanwhile
    if (btn) btn.classList.remove('loading');
    if (r.ok) {
      audio = new Audio(URL.createObjectURL(new Blob([r.audio], { type: 'audio/wav' })));
      audio.playbackRate = Math.min(1.3, Math.max(0.6, rate / 0.9));
      audio.onended = () => finishItem(my, btn);
      if (btn) { btn.classList.add('on'); btn.title = `Vorlesen / stoppen (${voiceName})`; }
      try { await audio.play(); return; } catch { /* fall through to Windows voice */ }
    } else if (btn) {
      btn.title = r.status === 429 ? 'Gemini-Kontingent für Stimmen erschöpft – Windows-Stimme' : `Gemini-Stimme nicht verfügbar (${r.error}) – Windows-Stimme`;
    }
  }
  if (!speakWindows(text, language, btn, my, rate)) finishItem(my, btn);
}

function speakWindows(text, language, btn, my, rate = 0.9) {
  if (!window.speechSynthesis) return false;
  if (!voices.length) loadVoices();
  if (!voices.length) {
    // Windows hands over its voice list a moment after start: try again then.
    const once = () => {
      speechSynthesis.removeEventListener('voiceschanged', once);
      loadVoices();
      if (my === speakSeq && !(voices.length && speakWindows(text, language, btn, my, rate))) finishItem(my, btn);
    };
    speechSynthesis.addEventListener('voiceschanged', once);
    return true; // pending
  }
  const voice = pickVoice(language);
  if (!voice) {
    if (btn) { btn.classList.add('none'); btn.title = `Keine Stimme für ${language || 'diese Sprache'} verfügbar`; }
    return false;
  }
  const u = new SpeechSynthesisUtterance(text);
  u.voice = voice;
  u.lang = voice.lang;
  u.rate = rate;
  u.onend = u.onerror = () => finishItem(my, btn);
  speakingBtn = btn || null;
  if (btn) { btn.classList.add('on'); btn.classList.remove('none'); }
  speechSynthesis.speak(u);
  return true;
}

function toggleSpeak(btn, text, language) {
  if (speakingBtn === btn) stopSpeaking(); // also cancels a voice that is still loading
  else speak(text, language, btn);
}

// What to say for a dictionary entry: the article with nouns ("das Haus", "en bil").
function spokenHeadword(e) {
  const lemma = e.lemma || current.word;
  const g = (e.gender || '').trim();
  return /^(der|die|das|le|la|l'|les|il|lo|gli|el|los|las|en|ett|the|a|an)$/i.test(g) ? `${g} ${lemma}` : lemma;
}

window.lex.onHidden(() => stopSpeaking());

// ---------- auto-size to content ----------
// Width depends on what is shown; height is measured after the width is set.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fitSeq = 0;
async function fitWindow(width) {
  const my = ++fitSeq;
  if (width) { await window.lex.fit({ width }); await sleep(60); }
  if (my !== fitSeq) return;
  const view = document.querySelector('.view.active');
  const main = document.querySelector('main');
  if (!view || !main) return;
  const cs = getComputedStyle(main);
  const needed = main.offsetTop + view.scrollHeight + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + 4;
  await window.lex.fit({ height: Math.ceil(needed) });
}

function widthForTranslation(t, source) {
  const longest = Math.max(source.length, ...Object.values(t.translations || {}).map((v) => String(v).length));
  if (longest < 140) return 460;
  if (longest < 380) return 580;
  if (longest < 900) return 700;
  return 820;
}

// ---------- views ----------
function showView(name) {
  window.lex.setView(name);
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.view === name));
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
  if (name === 'notebook') renderNotebook().then(() => fitWindow(440));
  if (name === 'settings') fillSettings().then(() => fitWindow(440));
}
document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => showView(t.dataset.view)));

// ---------- open from main ----------
window.lex.onOpen(async ({ word, view }) => {
  cfg = await window.lex.getConfig();
  $('hotkeyLabel').textContent = triggerText(cfg);
  if (view && view !== 'lookup') { showView(view); return; }
  showView('lookup');
  if (word) {
    $('q').value = word;
    lookup(word);
  } else {
    $('q').value = '';
    if (!current.quick) resetLookup();
    $('q').focus();
  }
});

function resetLookup() {
  $('empty').classList.remove('hidden');
  $('entry').classList.add('hidden');
  $('trans').classList.add('hidden');
  $('quickLoading').classList.add('hidden');
  $('error').classList.add('hidden');
}

// ---------- lookup ----------
$('searchForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const w = $('q').value.trim();
  if (w) { showView('lookup'); window.lex.setView('typed'); lookup(w); }
});

// More than three words, or a full sentence → translate instead of a dictionary entry.
function isPassage(text) {
  const words = text.trim().split(/\s+/).length;
  return words > 3 || (words > 1 && /[.!?;:]\s*$/.test(text.trim()));
}

// Select the looked-up text in the search box, so typing replaces it.
// Done once when a lookup starts, never when results arrive: by then you
// may already be typing the next word.
function selectQuery() {
  $('q').focus();
  $('q').select();
}

async function lookup(word) {
  stopSpeaking();
  selectQuery();
  if (isPassage(word)) return translateText(word);
  const seq = ++current.seq;
  current = { word, quick: null, full: null, seq };
  $('empty').classList.add('hidden');
  $('entry').classList.add('hidden');
  $('trans').classList.add('hidden');
  $('error').classList.add('hidden');
  $('quickLoading').classList.remove('hidden');

  if (!cfg) cfg = await window.lex.getConfig();
  if (!cfg.hasKey) { showError('NO_KEY'); return; }

  const q = await window.lex.quick(word, '');
  if (seq !== current.seq) return;
  $('quickLoading').classList.add('hidden');
  if (!q.ok) { showError(q.error); return; }
  current.quick = q.entry;
  renderQuick(q.entry, word);
  fitWindow(460);
  if (cfg.autoSpeak) {
    speak(spokenHeadword(q.entry), q.entry.language, $('speakWord'));
    if (cfg.speakDefinition && q.entry.short) speakAfter(q.entry.short, q.entry.language, $('speakShort'));
  }

  $('fullLoading').classList.remove('hidden');
  $('fullBody').replaceChildren();
  // German verbs: load the verb family in parallel with the full entry
  $('family').classList.add('hidden');
  if (isGermanVerb(q.entry)) loadFamily(q.entry.lemma || word, seq);
  const f = await window.lex.full(word, q.entry, '');
  if (seq !== current.seq) return;
  $('fullLoading').classList.add('hidden');
  if (!f.ok) {
    $('fullBody').replaceChildren(el('p', 'error', `Ausführlicher Eintrag nicht verfügbar: ${f.error}`));
    return;
  }
  current.full = f.entry;
  renderFull(f.entry);
  fitWindow($('family').classList.contains('hidden') ? undefined : 640);
  $('modelInfo').textContent = [q.entry.model, f.entry.model].filter((v, i, a) => v && a.indexOf(v) === i).join(' · ') + (q.cached && f.cached ? ' · cache' : '');
}

// ---------- German verb family ----------
function isGermanVerb(e) {
  return /german|deutsch/i.test(e.language || '') && /verb/i.test(e.partOfSpeech || '') && !/adverb/i.test(e.partOfSpeech || '');
}

async function loadFamily(lemma, seq) {
  $('family').classList.remove('hidden');
  $('famLoading').classList.remove('hidden');
  $('famList').replaceChildren();
  $('famBase').textContent = '';
  const r = await window.lex.family(lemma);
  if (seq !== current.seq) return;
  $('famLoading').classList.add('hidden');
  if (!r.ok || !r.entry.family?.length) { $('family').classList.add('hidden'); fitWindow(); return; }
  renderFamily(r.entry, lemma);
  fitWindow(640);
}

function renderFamily(fam, lemma) {
  $('famBase').textContent = fam.base ? `von „${fam.base}“` : '';
  const list = $('famList');
  list.replaceChildren();
  // **nach** in an example marks the preposition the verb governs
  const quote = (t) => {
    const q = document.createElement('q');
    const clean = String(t).replace(/^[„“"]+|[“”"]+$/g, '');
    clean.split(/\*\*(.+?)\*\*/).forEach((part, i) => {
      if (i % 2) q.append(el('b', 'fam-prep', part));
      else if (part) q.append(document.createTextNode(part.replace(/\*/g, '')));
    });
    return q;
  };
  for (const v of fam.family) {
    const row = el('div', 'fam-row');
    if (v.verb && v.verb.toLowerCase() === String(lemma).toLowerCase()) row.classList.add('current');
    row.append(el('div', 'fam-prefix', v.prefix || ''));
    const body = el('div');
    const title = el('div', 'fam-title');
    const verb = el('button', 'fam-verb', v.verb);
    verb.title = `${v.verb} nachschlagen`;
    verb.onclick = () => { $('q').value = v.verb; lookup(v.verb); };
    title.append(verb, el('span', v.separable ? 'fam-sep' : 'fam-insep', v.separable ? ' · trennbar' : ' · untrennbar'));
    for (const r of v.prepositions || []) {
      if (!r?.prep) continue;
      const chip = el('span', 'fam-rection');
      chip.append(el('b', null, r.prep));
      if (r.case) chip.append(document.createTextNode(` + ${r.case}`));
      title.append(chip);
    }
    body.append(title);
    const text = el('div', 'fam-text');
    if (v.meaning) text.append(document.createTextNode(v.meaning));
    // each example on its own line, easier to read
    const line = (label, sentence) => {
      const d = el('div', 'fam-ex');
      d.append(el('span', 'fam-label', label), quote(sentence));
      text.append(d);
    };
    if (v.present) line('Präsens', v.present);
    if (v.perfect) line('Perfekt', v.perfect);
    if (v.note) text.append(el('div', 'fam-note', v.note));
    body.append(text);
    row.append(body);
    list.append(row);
  }
}

function showError(msg) {
  $('quickLoading').classList.add('hidden');
  const box = $('error');
  box.replaceChildren();
  if (msg === 'NO_KEY' || msg === 'BAD_KEY') {
    box.append(el('p', null, msg === 'NO_KEY' ? 'Noch kein Gemini API key hinterlegt.' : 'Der Gemini API key wurde abgelehnt.'));
    const b = el('button', 'primary', 'Einstellungen öffnen');
    b.onclick = () => showView('settings');
    box.append(b);
  } else {
    box.append(el('p', null, `Fehler: ${msg}`));
    const b = el('button', 'primary', 'Nochmals versuchen');
    b.onclick = () => (current.passage ? translateText(current.word) : lookup(current.word));
    box.append(b);
  }
  box.classList.remove('hidden');
  fitWindow(440);
}

// ---------- translation of sentences / passages ----------
async function translateText(text) {
  stopSpeaking();
  $('family').classList.add('hidden');
  const seq = ++current.seq;
  current = { word: text, quick: null, full: null, seq, passage: true };
  $('empty').classList.add('hidden');
  $('entry').classList.add('hidden');
  $('trans').classList.add('hidden');
  $('error').classList.add('hidden');
  $('quickLoading').classList.remove('hidden');

  if (!cfg) cfg = await window.lex.getConfig();
  if (!cfg.hasKey) { showError('NO_KEY'); return; }

  const r = await window.lex.translate(text);
  if (seq !== current.seq) return;
  $('quickLoading').classList.add('hidden');
  if (!r.ok) { showError(r.error); return; }
  renderTranslation(text, r.entry, r.cached);
  fitWindow(widthForTranslation(r.entry, text));
  current.trans = r.entry;
  if (cfg.autoSpeak) speak(text, r.entry.language, $('speakSrc'));
}

function renderTranslation(text, t, cached) {
  $('trans').classList.remove('hidden');
  $('transLang').textContent = t.language || '';
  $('transSource').textContent = text;

  const box = $('transList');
  box.replaceChildren();
  for (const [lang, val] of Object.entries(t.translations || {})) {
    if (!val) continue;
    const item = el('div', 'tr-item');
    const head = el('div', 'tr-head');
    head.append(el('span', 'tr-lang', code(lang)));
    const copy = el('button', 'copy', 'Kopieren');
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(val); copy.textContent = 'Kopiert ✓'; } catch { copy.textContent = 'Fehler'; }
      setTimeout(() => { copy.textContent = 'Kopieren'; }, 1500);
    };
    head.append(copy);
    item.append(head, el('p', 'tr-text', val));
    box.append(item);
  }

  const gl = $('transGlossary');
  gl.replaceChildren();
  if (t.glossary?.length) {
    const list = el('div', 'gloss');
    for (const g of t.glossary) {
      const row = el('div', 'gloss-row');
      const w = el('button', 'chip', g.word);
      w.title = `${g.lemma || g.word} nachschlagen`;
      w.onclick = () => { $('q').value = g.lemma || g.word; lookup(g.lemma || g.word); };
      row.append(w);
      if (g.lemma && g.lemma !== g.word) row.append(el('span', 'gloss-lemma', `← ${g.lemma}`));
      row.append(el('span', 'gloss-mean', g.meaning || ''));
      list.append(row);
    }
    gl.append(block('Wörter', list));
  }
  if (t.notes) gl.append(block('Hinweis', t.notes));
  $('transModel').textContent = (t.model || '') + (cached ? ' · cache' : '');
}

function genderClass(g) {
  const s = (g || '').toLowerCase().trim();
  if (/^der\b|masc/.test(s)) return 'der';
  if (/^die\b|fem/.test(s)) return 'die';
  if (/^das\b|neut/.test(s)) return 'das';
  return '';
}

function renderQuick(e, looked) {
  $('entry').classList.remove('hidden');
  $('lemma').textContent = e.lemma || looked;
  const g = $('gender');
  g.textContent = e.gender || '';
  g.className = `gender ${genderClass(e.gender)}`;

  const meta = $('meta');
  meta.replaceChildren();
  const parts = [e.partOfSpeech, e.plural ? `Pl. ${e.plural}` : null, e.forms, e.language].filter(Boolean);
  parts.forEach((p, i) => {
    if (i) meta.append(el('span', 'sep', '·'));
    meta.append(el('span', null, p));
  });
  if (e.ipa) { meta.append(el('span', 'sep', '·')); meta.append(el('span', 'ipa', `/${e.ipa.replace(/^\/|\/$/g, '')}/`)); }

  const lemmaDiffers = e.lemma && e.lemma.toLowerCase() !== looked.toLowerCase();
  $('inflected').textContent = lemmaDiffers ? `„${looked}“${e.inflectedFrom ? ` – ${e.inflectedFrom}` : ''}` : '';
  $('short').textContent = e.short || '';
  $('speakShort').classList.toggle('hidden', !e.short);

  const dl = $('translations');
  dl.replaceChildren();
  for (const [lang, val] of Object.entries(e.translations || {})) {
    if (!val) continue;
    dl.append(el('dt', null, code(lang)), el('dd', null, val));
  }
  $('modelInfo').textContent = e.model || '';
  updateStar();
}

function chips(list) {
  const box = el('div', 'chips');
  for (const w of list) {
    const c = el('button', 'chip', w);
    c.onclick = () => { $('q').value = w; lookup(w); };
    box.append(c);
  }
  return box;
}

function block(title, content) {
  const b = el('div', 'block');
  b.append(el('h3', null, title));
  b.append(typeof content === 'string' ? el('p', null, content) : content);
  return b;
}

let firstSenseBtn = null;
function speakButton(title) {
  const b = document.createElement('button');
  b.className = 'speak';
  b.title = title;
  b.setAttribute('aria-label', title);
  b.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9H4z"/><path class="w1" d="M16 9.5a3.5 3.5 0 0 1 0 5"/><path class="w2" d="M18.5 7a7 7 0 0 1 0 10"/></svg>';
  return b;
}

function renderFull(f) {
  firstSenseBtn = null;
  const body = $('fullBody');
  body.replaceChildren();
  (f.senses || []).forEach((s, i) => {
    const d = el('div', 'sense');
    d.append(el('span', 'n', `${i + 1}`));
    const def = el('div', 'def', s.definition || '');
    if (s.register) def.append(el('span', 'reg', s.register));
    if (s.definition) {
      const b = speakButton('Bedeutung vorlesen');
      b.classList.add('small');
      b.onclick = () => toggleSpeak(b, s.definition, current.quick?.language);
      def.append(b);
      if (i === 0) firstSenseBtn = b;
    }
    d.append(def);
    const tr = Object.entries(s.translations || {}).filter(([, v]) => v).map(([k, v]) => `${code(k)} ${v}`).join('  ·  ');
    if (tr) d.append(el('div', 'tr', tr));
    for (const ex of s.examples || []) d.append(el('p', 'ex', ex));
    body.append(d);
  });
  if (f.grammarNotes) body.append(block('Grammatik', f.grammarNotes));
  if (f.synonyms?.length) body.append(block('Synonyme', chips(f.synonyms)));
  if (f.antonyms?.length) body.append(block('Gegenteil', chips(f.antonyms)));
  if (f.collocations?.length) body.append(block('Typische Verbindungen', f.collocations.join(' · ')));
  if (f.idioms?.length) {
    const box = el('div');
    for (const id of f.idioms) {
      const p = el('p', 'idiom');
      p.append(el('b', null, id.phrase), document.createTextNode(` – ${id.meaning}`));
      box.append(p);
    }
    body.append(block('Redewendungen', box));
  }
  if (f.etymology) body.append(block('Herkunft', f.etymology));
}

// ---------- external dictionaries ----------
const LINKS = {
  dwds: (w) => `https://www.dwds.de/wb/${encodeURIComponent(w)}`,
  wiktionary: (w) => `https://de.wiktionary.org/wiki/${encodeURIComponent(w)}`,
  duden: (w) => `https://www.duden.de/suchen/dudenonline/${encodeURIComponent(w)}`,
  leo: (w) => `https://dict.leo.org/german-english/${encodeURIComponent(w)}`,
};
document.querySelectorAll('[data-link]').forEach((b) => b.addEventListener('click', () => {
  const w = current.quick?.lemma || current.word;
  if (w) window.lex.openExternal(LINKS[b.dataset.link](w));
}));

// ---------- notebook ----------
async function updateStar() {
  const nb = await window.lex.notebook();
  const on = !!current.quick && nb.some((x) => x.lemma.toLowerCase() === current.quick.lemma?.toLowerCase());
  $('saveBtn').textContent = on ? '★' : '☆';
  $('saveBtn').classList.toggle('on', on);
}
$('saveBtn').addEventListener('click', async () => {
  if (!current.quick) return;
  if ($('saveBtn').classList.contains('on')) await window.lex.unsave(current.quick.lemma);
  else await window.lex.save({ ...current.quick, lemma: current.quick.lemma || current.word, looked: current.word });
  updateStar();
});

async function renderNotebook() {
  const nb = await window.lex.notebook();
  $('nbCount').textContent = nb.length === 1 ? '1 Wort' : `${nb.length} Wörter`;
  const ul = $('nbList');
  ul.replaceChildren();
  if (!nb.length) { ul.append(el('li', 'm', 'Noch leer – mit ☆ im Eintrag speichern.')); return; }
  for (const x of nb) {
    const li = el('li');
    const w = el('button', 'w', x.lemma);
    w.onclick = () => { $('q').value = x.lemma; showView('lookup'); lookup(x.lemma); };
    li.append(w);
    if (x.gender) li.append(el('span', 'g', x.gender));
    li.append(el('span', 'm', x.short || Object.values(x.translations || {})[0] || ''));
    const del = el('button', 'x', '×');
    del.title = 'Entfernen';
    del.onclick = async () => { await window.lex.unsave(x.lemma); renderNotebook(); };
    li.append(del);
    ul.append(li);
  }
}
$('exportBtn').addEventListener('click', () => window.lex.exportNotebook());

// ---------- settings ----------
async function fillSettings() {
  cfg = await window.lex.getConfig();
  $('sKey').value = cfg.apiKey;
  $('sHotkey').value = cfg.hotkey;
  $('sDbl').checked = cfg.ctrlDoubleClick;
  $('sZero').checked = cfg.ctrlOneOne !== false;
  $('sLang').value = cfg.sourceLanguage;
  $('sBlur').checked = cfg.closeOnBlur;
  $('sPos').value = cfg.popupPosition === 'corner' ? 'corner' : 'inplace';
  $('sSpeak').checked = cfg.autoSpeak !== false;
  $('sSpeakDef').checked = !!cfg.speakDefinition;
  $('sRate').value = cfg.speechRate || 0.9;
  $('sVoice').value = (cfg.voiceEngine || 'gemini') === 'windows' ? 'windows' : `gemini:${cfg.voiceName || 'Kore'}`;
  loadVoices();
  const have = Object.keys(LANG_TAGS).filter((k) => k !== 'latin' && pickVoice(k));
  const names = { german: 'Deutsch', english: 'English', french: 'Français', italian: 'Italiano', spanish: 'Español', swedish: 'Svenska', portuguese: 'Português' };
  $('voiceInfo').textContent = voices.length
    ? `Stimmen auf diesem PC: ${have.map((k) => names[k]).join(', ') || 'keine passenden'}${have.includes('italian') ? ' (Latein über Italienisch)' : ''}. Weitere: Windows-Einstellungen → Zeit und Sprache → Sprache → Sprachpaket mit „Sprachausgabe“.`
    : 'Keine Windows-Stimmen gefunden.';
  document.querySelectorAll('#sInto input').forEach((c) => { c.checked = cfg.translateInto.includes(c.value); });
  document.querySelectorAll('#sSentInto input').forEach((c) => { c.checked = (cfg.sentenceTranslateInto || []).includes(c.value); });
  const st = $('sStatus');
  st.className = 'status';
  st.textContent = !cfg.hasKey ? 'Bitte API key eintragen.'
    : !cfg.mouseOk ? 'Ctrl+Doppelklick konnte nicht aktiviert werden.'
    : !cfg.keysOk ? 'Ctrl+1 1 konnte nicht aktiviert werden.'
    : !cfg.hotkeyOk ? `Kürzel ${cfg.hotkey} ist belegt – bitte ein anderes wählen.` : '';
  if (!cfg.hasKey || !cfg.hotkeyOk || !cfg.mouseOk || !cfg.keysOk) st.classList.add('err');
}

$('settingsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const st = $('sStatus');
  st.className = 'status';
  st.textContent = 'Speichere…';
  const into = [...document.querySelectorAll('#sInto input:checked')].map((c) => c.value);
  const sentInto = [...document.querySelectorAll('#sSentInto input:checked')].map((c) => c.value);
  const res = await window.lex.setConfig({
    apiKey: $('sKey').value.trim(),
    hotkey: $('sHotkey').value.trim(),
    ctrlDoubleClick: $('sDbl').checked,
    ctrlOneOne: $('sZero').checked,
    sourceLanguage: $('sLang').value,
    translateInto: into.length ? into : ['English'],
    sentenceTranslateInto: sentInto.length ? sentInto : ['German', 'English'],
    closeOnBlur: $('sBlur').checked,
    popupPosition: $('sPos').value,
    autoSpeak: $('sSpeak').checked,
    speakDefinition: $('sSpeakDef').checked,
    speechRate: parseFloat($('sRate').value) || 0.9,
    voiceEngine: $('sVoice').value === 'windows' ? 'windows' : 'gemini',
    voiceName: $('sVoice').value.startsWith('gemini:') ? $('sVoice').value.slice(7) : (cfg.voiceName || 'Kore'),
  });
  if (!res.ok) { st.textContent = res.error; st.classList.add('err'); return; }
  cfg = await window.lex.getConfig();
  $('sKey').value = cfg.apiKey;
  $('hotkeyLabel').textContent = triggerText(cfg);
  if (!res.hotkeyOk) { st.textContent = 'Gespeichert, aber das Kürzel ist schon belegt.'; st.classList.add('err'); }
  else st.textContent = 'Gespeichert ✓';
});

$('speakWord').addEventListener('click', () => {
  if (current.quick) toggleSpeak($('speakWord'), spokenHeadword(current.quick), current.quick.language);
});
$('speakShort').addEventListener('click', () => {
  if (current.quick?.short) toggleSpeak($('speakShort'), current.quick.short, current.quick.language);
});
$('speakSrc').addEventListener('click', () => {
  if (current.trans) toggleSpeak($('speakSrc'), current.word, current.trans.language);
});

// Try a voice before saving: applies the chosen voice just for this sample.
$('voiceTest').addEventListener('click', () => {
  const v = $('sVoice').value;
  speak('Guten Tag! Das ist meine Stimme. Gefällt sie dir?', 'German', $('voiceTest'), {
    engine: v === 'windows' ? 'windows' : 'gemini',
    voice: v.startsWith('gemini:') ? v.slice(7) : undefined,
    rate: parseFloat($('sRate').value) || 0.9,
  });
});

// ---------- window controls ----------
let pinned = false;
$('pinBtn').addEventListener('click', () => {
  pinned = !pinned;
  $('pinBtn').setAttribute('aria-pressed', String(pinned));
  window.lex.pin(pinned);
});
$('closeBtn').addEventListener('click', () => window.lex.hide());
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { stopSpeaking(); window.lex.hide(); }
  if (e.key === 'k' && e.ctrlKey) { e.preventDefault(); $('q').focus(); $('q').select(); }
});
