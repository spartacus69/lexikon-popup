// Gemini calls, made from the main process (the key never reaches the page).
// Two passes per word:
//   quick – lemma, part of speech, gender/plural, short translations (~1–3 s)
//   full  – definitions, examples, synonyms, idioms (filled in afterwards)

const API = 'https://generativelanguage.googleapis.com/v1beta';

// Preference order; the first one the key can use wins. Model names change,
// so we also ask the API which models exist (see pickModels).
const QUICK_PREFS = ['flash-lite', 'flash'];
const FULL_PREFS = ['flash', 'flash-lite', 'pro'];

let modelCache = null;

async function listModels(apiKey) {
  const res = await fetch(`${API}/models?pageSize=200&key=${apiKey}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || `HTTP ${res.status}`);
  return (data.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, ''))
    .filter((n) => /^gemini-/.test(n) && !/(image|tts|audio|live|embedding|vision|exp-\d|preview-\d\d-\d\d)/.test(n));
}

// Newest version first: gemini-3.0-flash > gemini-2.5-flash > gemini-2.0-flash
function versionOf(name) {
  const m = name.match(/gemini-(\d+(?:\.\d+)?)/);
  return m ? parseFloat(m[1]) : 0;
}

function rank(models, prefs) {
  const out = [];
  for (const p of prefs) {
    const re = new RegExp(`-${p}(?:-latest)?$|-${p}-\\d{3}$`);
    const hits = models.filter((n) => re.test(n) && !out.includes(n));
    hits.sort((a, b) => versionOf(b) - versionOf(a) || a.length - b.length);
    out.push(...hits);
  }
  return out;
}

async function pickModels(cfg) {
  if (!modelCache) {
    try {
      const all = await listModels(cfg.apiKey);
      modelCache = { quick: rank(all, QUICK_PREFS), full: rank(all, FULL_PREFS) };
    } catch (e) {
      // Listing failed (bad key, network): fall back to well-known names.
      modelCache = {
        quick: ['gemini-2.5-flash-lite', 'gemini-2.5-flash'],
        full: ['gemini-2.5-flash', 'gemini-2.5-flash-lite'],
        error: e.message,
      };
    }
  }
  return {
    quick: cfg.quickModel ? [cfg.quickModel, ...modelCache.quick] : modelCache.quick,
    full: cfg.fullModel ? [cfg.fullModel, ...modelCache.full] : modelCache.full,
  };
}

function resetModels() {
  modelCache = null;
}

async function callModel(model, apiKey, prompt, maxOutputTokens, timeoutMs, withThinkingOff) {
  const generationConfig = { responseMimeType: 'application/json', maxOutputTokens, temperature: 0.2 };
  // Thinking is slow and eats output tokens; switch it off where the model allows.
  if (withThinkingOff) generationConfig.thinkingConfig = { thinkingBudget: 0 };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${API}/models/${model}:generateContent?key=${apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig }),
      signal: ctrl.signal,
    });
    const data = await res.json();
    if (!res.ok) {
      const err = new Error(data.error?.message || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    const text = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
    return parseJson(text);
  } finally {
    clearTimeout(timer);
  }
}

function parseJson(text) {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '');
  try {
    return JSON.parse(t);
  } catch {
    const a = t.indexOf('{');
    const b = t.lastIndexOf('}');
    if (a >= 0 && b > a) return JSON.parse(t.slice(a, b + 1));
    throw new Error('The model returned something that is not JSON.');
  }
}

async function generateJSON(models, cfg, prompt, maxOutputTokens, timeoutMs) {
  if (!cfg.apiKey) throw new Error('NO_KEY');
  let lastErr;
  for (const model of models.slice(0, 4)) {
    for (const thinkingOff of [true, false]) {
      try {
        const json = await callModel(model, cfg.apiKey, prompt, maxOutputTokens, timeoutMs, thinkingOff);
        return { json, model };
      } catch (e) {
        lastErr = e;
        if (e.name === 'AbortError') { lastErr = new Error(`${model} timed out`); break; }
        // Model rejects a zero thinking budget → retry same model without it.
        // A 400 with our thinking setting usually means this model doesn't accept
        // a zero budget (Gemini 3 answers with a generic "invalid argument"):
        // retry the same model without it.
        if (thinkingOff && e.status === 400) continue;
        if (e.status === 400 && /API key/i.test(e.message)) throw new Error('BAD_KEY');
        break; // try next model
      }
    }
  }
  throw lastErr || new Error('No Gemini model available for this key.');
}

function langLine(cfg) {
  return cfg.sourceLanguage && cfg.sourceLanguage !== 'auto'
    ? `The word is ${cfg.sourceLanguage}.`
    : 'Detect the language of the word (most likely German, French, English, Italian, Latin, Spanish or Swedish).';
}

function quickPrompt(word, context, cfg) {
  return `You are a precise bilingual dictionary. ${langLine(cfg)}
Looked-up text: "${word}"
${context ? `It appeared in this sentence: "${context}"` : ''}
Reduce inflected forms to the dictionary form (lemma). If it is a phrase, treat it as one entry.
Translate into: ${cfg.translateInto.join(', ')} (skip the word's own language).
Return ONLY JSON:
{"lemma": string, "language": string, "partOfSpeech": string,
 "gender": string|null (article for nouns: der/die/das, le/la, il/la, en/ett …),
 "plural": string|null, "forms": string|null (key forms: verb principal parts, comparative, Latin genitive, Swedish definite and plural forms …),
 "ipa": string|null, "inflectedFrom": string|null (what form the looked-up text was, if not the lemma),
 "short": string (one-line meaning in the word's own language),
 "translations": {"<Language>": "comma-separated equivalents"}}`;
}

function fullPrompt(word, quick, context, cfg) {
  return `You are a careful monolingual and bilingual dictionary (style: Duden / DWDS / Le Robert).
Entry: "${quick?.lemma || word}" (${quick?.language || 'language unknown'}, ${quick?.partOfSpeech || ''}).
${context ? `Seen in: "${context}"` : ''}
Translate glosses into: ${cfg.translateInto.join(', ')} (skip the word's own language).
Return ONLY JSON:
{"senses": [{"definition": string (in the word's own language), "translations": {"<Language>": string},
             "register": string|null, "examples": [string] (1–2 natural sentences in the word's language)}] (max 5, most common first),
 "synonyms": [string], "antonyms": [string],
 "collocations": [string] (typical word combinations, max 6),
 "idioms": [{"phrase": string, "meaning": string}] (max 3),
 "etymology": string|null (one sentence),
 "grammarNotes": string|null (e.g. case government, separable prefix, auxiliary, irregularities)}`;
}

async function quickLookup(word, context, cfg) {
  const models = await pickModels(cfg);
  return generateJSON(models.quick, cfg, quickPrompt(word, context, cfg), 1024, 15000);
}

// German verbs: the family of prefix verbs built on the same base verb
// (absuchen, durchsuchen, aussuchen …), each separable or not, with examples.
function familyPrompt(lemma) {
  return `You are a German grammar expert (style: Duden, DWDS). The German verb is "${lemma}".
Determine its base verb without prefix (e.g. "absuchen" → "suchen", "verstehen" → "stehen", "suchen" → "suchen").
List the most common verbs formed from that base with a prefix (separable prefixes like ab-, an-, auf-, aus-, bei-, ein-, mit-, nach-, vor-, weg-, zu-, zurück-; inseparable ones like be-, emp-, ent-, er-, ge-, miss-, ver-, zer-; and the two-way prefixes durch-, über-, um-, unter-, wider-, wieder-), ordered from most to least common. Only real, current verbs; max 12. If a two-way prefix gives two verbs with different meanings (e.g. "umfahren"), list both as separate entries.
Return ONLY JSON:
{"base": string (the base verb),
 "family": [{"prefix": string (e.g. "ab-"),
             "verb": string (infinitive),
             "separable": boolean,
             "meaning": string (one short sentence in German),
             "prepositions": [{"prep": string, "case": "Akk."|"Dat."|"Gen."}] (prepositions the verb governs, i.e. its fixed prepositional object, most common first, max 3; e.g. verklagen → auf + Akk., wegen + Gen.; anklagen → wegen + Gen.; [] if it has none),
             "present": string (natural Präsens example sentence),
             "perfect": string (natural Perfekt example sentence),
             "note": string|null (only if useful: stress, no ge- in Perfekt, reflexive, case, two-way prefix)}]}
Prepositions in the examples: if the verb governs a preposition, use it in at least one of the two examples (if it governs two, use a different one in each). Wrap exactly that preposition in double asterisks, including contracted forms: "Sie hat die Firma **auf** Schadenersatz verklagt.", "Er sucht **nach** dem Schlüssel." Never mark a separated verb prefix ("Er hört damit auf") or a preposition that only gives place, time or manner and is not governed by the verb. Use asterisks nowhere else.
If "${lemma}" is not a German verb or has no prefix family, return {"base": null, "family": []}.`;
}

async function verbFamily(lemma, cfg) {
  const models = await pickModels(cfg);
  return generateJSON(models.full, cfg, familyPrompt(lemma), 8192, 45000);
}

async function fullLookup(word, quick, context, cfg) {
  const models = await pickModels(cfg);
  return generateJSON(models.full, cfg, fullPrompt(word, quick, context, cfg), 8192, 45000);
}

function translatePrompt(text, cfg) {
  return `You are an expert translator. ${langLine(cfg).replace('the word', 'the text')}
Text:
"""${text}"""
Translate it faithfully and idiomatically into: ${cfg.sentenceTranslateInto.join(', ')} (skip the text's own language; if it is already in all of them, translate into English).
For Latin, Greek or older/literary texts keep the meaning precise; mention in "notes" anything a reader would need (an ambiguous construction, an allusion, a quotation's source if well known).
Return ONLY JSON:
{"language": string (language of the text),
 "translations": {"<Language>": string},
 "glossary": [{"word": string (as it appears), "lemma": string, "meaning": string (short, in ${cfg.sentenceTranslateInto[0] || 'English'})}] (the 3–8 words a learner would most likely need to look up; empty for simple texts),
 "notes": string|null (one or two sentences, or null)}`;
}

async function translate(text, cfg) {
  const models = await pickModels(cfg);
  const tokens = Math.min(8192, 1024 + text.length * 4);
  return generateJSON(models.full, cfg, translatePrompt(text, cfg), tokens, 45000);
}

async function testKey(apiKey) {
  const models = await listModels(apiKey);
  return models.length;
}

module.exports = { quickLookup, fullLookup, translate, verbFamily, testKey, resetModels };
