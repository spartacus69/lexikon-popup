// Grabs the currently selected text in whatever app has focus (Windows):
// waits for you to let go of the hotkey, sends Ctrl+C, reads the clipboard,
// then puts your previous clipboard content back.
const { clipboard } = require('electron');

let user32 = null;
let keybd_event = null;
let GetAsyncKeyState = null;

if (process.platform === 'win32') {
  try {
    const koffi = require('koffi');
    user32 = koffi.load('user32.dll');
    keybd_event = user32.func('void __stdcall keybd_event(uint8_t bVk, uint8_t bScan, uint32_t dwFlags, uintptr_t dwExtraInfo)');
    GetAsyncKeyState = user32.func('int16_t __stdcall GetAsyncKeyState(int vKey)');
  } catch (e) {
    console.error('[lexikon-popup] koffi not available, selection capture disabled:', e.message);
  }
}

const VK = { SHIFT: 0x10, CONTROL: 0x11, MENU: 0x12, LWIN: 0x5b, RWIN: 0x5c, C: 0x43, L: 0x4c };
const KEYUP = 0x0002;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function isDown(vk) {
  return (GetAsyncKeyState(vk) & 0x8000) !== 0;
}

async function waitForModifiersReleased(maxMs = 800) {
  const keys = [VK.SHIFT, VK.CONTROL, VK.MENU, VK.LWIN, VK.RWIN];
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    if (!keys.some(isDown)) return true;
    await sleep(15);
  }
  return false;
}

function sendCtrlC() {
  // If you are still holding Ctrl (Ctrl+double-click), only tap C:
  // releasing a Ctrl you physically hold would confuse Windows.
  const ctrlHeld = isDown(VK.CONTROL);
  if (!ctrlHeld) keybd_event(VK.CONTROL, 0, 0, 0);
  keybd_event(VK.C, 0, 0, 0);
  keybd_event(VK.C, 0, KEYUP, 0);
  if (!ctrlHeld) keybd_event(VK.CONTROL, 0, KEYUP, 0);
}

// Returns the selected text, or '' if nothing was selected.
async function getSelectedText({ fromMouse = false } = {}) {
  if (!keybd_event) return '';

  const saved = {
    text: clipboard.readText(),
    html: clipboard.readHTML(),
    image: clipboard.readImage(),
  };
  const marker = `__lexikon_${Date.now()}__`;
  clipboard.writeText(marker);

  if (fromMouse) {
    // Ctrl may stay down (that's fine), but Shift/Alt/Win would turn the copy into something else.
    const start = Date.now();
    while (Date.now() - start < 600 && [VK.SHIFT, VK.MENU, VK.LWIN, VK.RWIN].some(isDown)) await sleep(15);
  } else {
    await waitForModifiersReleased();
  }
  sendCtrlC();

  let selected = '';
  const start = Date.now();
  while (Date.now() - start < 500) {
    await sleep(25);
    const now = clipboard.readText();
    if (now !== marker) { selected = now; break; }
  }

  // Restore what was on the clipboard before.
  if (!saved.image.isEmpty()) clipboard.writeImage(saved.image);
  else if (saved.html) clipboard.write({ text: saved.text, html: saved.html });
  else clipboard.writeText(saved.text || '');

  return cleanSelection(selected);
}

function cleanSelection(s) {
  if (!s) return '';
  let t = s.replace(/\s+/g, ' ').trim();
  if (t.split(' ').length <= 3) {
    // a word or short phrase: strip quotes/punctuation hugging it: «Haus», "Haus,", (Haus)
    t = t.replace(/^[\s"'„“”‚‘’«»‹›(\[{¿¡]+|[\s"'„“”‚‘’«»‹›)\]}.,;:!?…]+$/g, '');
  }
  if (t.length > 3000) t = t.slice(0, 3000); // a passage, not a whole document
  return t;
}

module.exports = { getSelectedText, cleanSelection };
