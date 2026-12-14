// Natural-sounding speech with Gemini's text-to-speech models (uses the same
// API key). Returns a WAV file; results are cached on disk so a word you
// hear again plays instantly and costs nothing.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const store = require('./store');

const API = 'https://generativelanguage.googleapis.com/v1beta';
const FALLBACK_MODELS = ['gemini-2.5-flash-preview-tts', 'gemini-2.5-flash-tts', 'gemini-2.5-pro-preview-tts'];
const MAX_CACHE_FILES = 600;

let models = null;

function versionOf(name) {
  const m = name.match(/gemini-(\d+(?:\.\d+)?)/);
  return m ? parseFloat(m[1]) : 0;
}

async function ttsModels(apiKey) {
  if (models) return models;
  try {
    const res = await fetch(`${API}/models?pageSize=200&key=${apiKey}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || `HTTP ${res.status}`);
    const found = (data.models || [])
      .map((m) => m.name.replace(/^models\//, ''))
      .filter((n) => /tts/i.test(n));
    // flash before pro (faster), newest version first
    found.sort((a, b) => (/flash/.test(b) - /flash/.test(a)) || versionOf(b) - versionOf(a));
    models = found.length ? found : FALLBACK_MODELS;
  } catch {
    models = FALLBACK_MODELS;
  }
  return models;
}

function cacheDir() {
  const d = path.join(store.dir(), 'tts');
  fs.mkdirSync(d, { recursive: true });
  // recordings from 0.7.0 contain the spoken instruction: delete them once
  const marker = path.join(d, '.v2');
  if (!fs.existsSync(marker)) {
    for (const f of fs.readdirSync(d)) { try { fs.unlinkSync(path.join(d, f)); } catch { /* ignore */ } }
    fs.writeFileSync(marker, '');
  }
  return d;
}

function trimCache(dir) {
  try {
    const files = fs.readdirSync(dir).map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }));
    if (files.length <= MAX_CACHE_FILES) return;
    files.sort((a, b) => a.t - b.t);
    for (const { f } of files.slice(0, files.length - MAX_CACHE_FILES)) fs.unlinkSync(path.join(dir, f));
  } catch { /* best effort */ }
}

// Gemini returns raw 16-bit PCM; wrap it in a WAV header so <audio> can play it.
function pcmToWav(pcm, rate = 24000, channels = 1, bits = 16) {
  const h = Buffer.alloc(44);
  const byteRate = (rate * channels * bits) / 8;
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(byteRate, 28); h.writeUInt16LE((channels * bits) / 8, 32); h.writeUInt16LE(bits, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

// Only the text itself is sent: the speech models read any instruction
// aloud too ("please read…"). They detect the language on their own.
function speechText(text) {
  return text.trim();
}

async function synthesize(text, language, voice) {
  const cfg = store.getConfig();
  if (!cfg.apiKey) throw new Error('NO_KEY');
  const key = crypto.createHash('sha1').update(`v2|${voice}|${language}|${text}`).digest('hex');
  const dir = cacheDir();
  const file = path.join(dir, `${key}.wav`);
  if (fs.existsSync(file)) {
    const now = new Date();
    try { fs.utimesSync(file, now, now); } catch { /* ignore */ }
    return { wav: fs.readFileSync(file), cached: true };
  }

  const list = await ttsModels(cfg.apiKey);
  let lastErr;
  for (const model of list.slice(0, 3)) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 40000);
    try {
      const res = await fetch(`${API}/models/${model}:generateContent?key=${cfg.apiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: speechText(text) }] }],
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        lastErr = new Error(data.error?.message || `HTTP ${res.status}`);
        lastErr.status = res.status;
        if (res.status === 429) break; // quota: no point trying other models now
        continue;
      }
      const part = (data.candidates?.[0]?.content?.parts || []).find((p) => p.inlineData?.data);
      if (!part) { lastErr = new Error('No audio in the answer'); continue; }
      const rate = Number((part.inlineData.mimeType || '').match(/rate=(\d+)/)?.[1]) || 24000;
      const raw = Buffer.from(part.inlineData.data, 'base64');
      const wav = /wav/i.test(part.inlineData.mimeType || '') ? raw : pcmToWav(raw, rate);
      fs.writeFileSync(file, wav);
      trimCache(dir);
      return { wav, model };
    } catch (e) {
      lastErr = e.name === 'AbortError' ? new Error(`${model} timed out`) : e;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr || new Error('No speech model available');
}

module.exports = { synthesize };
