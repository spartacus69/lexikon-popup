# Lexikon Popup

Hold **Ctrl** and double-click a word anywhere on screen (browser, Word, PDF, email…), and a Lexikon entry pops up next to the mouse.

## Install (Windows)

1. Unzip `Lexikon-Popup-0.10.0-win.zip`, for example to `C:\Users\alex\Apps\Lexikon Popup`.
2. Double-click **Lexikon Popup.exe**. Windows SmartScreen may warn because the app is not signed: choose *More info → Run anyway*.
3. On first start the **Settings** tab opens. Paste your Gemini API key (the same one Lexikon uses: `VITE_GEMINI_API_KEY` in its `.env` file) and click *Speichern*.
4. A gold **L** appears in the system tray (bottom right, maybe under the ^ arrow). Right-click it and tick **Start with Windows** to have it ready every day.

## Use

| Action | What happens |
|---|---|
| **Ctrl + double-click** a word | Popup at the mouse with the entry |
| Select a sentence or several words, then hold **Ctrl** and tap **1** twice (Ctrl + 1 1) | Translation into German and English (configurable), with the key words explained |
| Optional: select text, press your shortcut | Same, for phrases (set a shortcut in Settings) |
| Type in the box at the top + Enter | Look up another word |
| Click a synonym | Look that up |
| ☆ | Save to the notebook (Notizbuch tab, CSV export) |
| 📌 Pin | Keep the popup open when you click elsewhere |
| 🔊 | Read the word (with article) or the original sentence aloud, or stop. Automatic by default |
| 🔊 next to a definition | Read that definition aloud (in the word's language). Optional: read the short meaning (the line above the translations) automatically after the word |
| German verb | Extra section *Verbfamilie*: the prefix verbs of the same base (ab-, durch-, aus- …), each marked trennbar / untrennbar, with meaning, governed prepositions (e.g. wegen + Gen., bold in the examples) and Präsens/Perfekt examples. Click a verb to look it up |
| **Esc** | Close |
| DWDS / Wiktionary / Duden / LEO | Open the word on that site |

The popup shows a short entry first (article, plural, translations), usually in 1–3 seconds. Senses, examples, synonyms, idioms and etymology are then filled in. Words you've looked up before open instantly from the cache.

## Settings

- **Ctrl + double-click**: on by default.
- **Ctrl + 1 1**: on by default. Works with the number-row 1 and the keypad 1. A single Ctrl+1 is held back for under half a second and then passed on to the program, so its normal function (e.g. first browser tab) still works.
- **Extra shortcut** (optional): for selected phrases, e.g. `Control+Alt+L` or `Control+Shift+Space`. Avoid `Control+L` (browser address bar).
- **Read aloud**: automatic on/off, speed and voice. Default: natural Gemini voices (same API key, 1–3 s, cached on disk so repeats are instant). Fallback and offline option: the voices installed in Windows.
- **Popup position**: next to the selected text (default), or the top-right corner of the monitor you're working on.
- **Language of the word**: auto-detect, or fix it (German, French, English, Italian, Latin, Spanish, Swedish).
- **Translate into**: any of German, English, Spanish, French, Italian, Swedish.

Your data (settings, cache, notebook) is in `%APPDATA%\Lexikon Popup`. Tray menu → *Open data folder*.

## How it works

- `src/main.js`: tray, global shortcut, popup window, Gemini calls (the key stays in the main process)
- `src/mousehook.js`: detects Ctrl+double-click system-wide (a low-level mouse hook)
- `src/keyhook.js`: detects Ctrl+1 1 system-wide (a low-level keyboard hook)
- `src/selection.js`: sends Ctrl+C to the active app, reads the selection, then restores your previous clipboard
- `src/tts.js`: natural speech via Gemini's text-to-speech models, with a disk cache
- `src/gemini.js`: picks the newest available Flash-Lite/Flash models for your key, with thinking switched off for speed
- `renderer/`: the popup UI

## Develop

```
npm install
npm start          # run from source
npm run dist       # build dist/Lexikon Popup-<version>-win.zip
```

## Known limits

- In some apps that block simulated keystrokes (e.g. some admin-elevated programs), the selection can't be read. The popup then opens with an empty box to type in.
- Only text on the clipboard is restored exactly. Formatted text and images are restored too, but some special formats (e.g. Excel cell ranges) aren't.
