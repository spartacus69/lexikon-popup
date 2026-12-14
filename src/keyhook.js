// Global "Ctrl + 1 1" detector (Windows): hold Ctrl and tap 0 twice,
// like DeepL's Ctrl+C+C. Works with the 1 on the number row and on the
// numeric keypad. Low-level keyboard hook via koffi.
//
// Ctrl+1 means something in other programs (browsers jump to the first tab,
// Excel opens Format Cells), so a single Ctrl+1 is held back briefly: if no second 1 follows,
// it is passed on to the program as if nothing happened.

let started = false;
let stopImpl = null;

function start(onTrigger) {
  if (started || process.platform !== 'win32') return false;
  let koffi;
  try { koffi = require('koffi'); } catch { return false; }

  const user32 = koffi.load('user32.dll');
  const kernel32 = koffi.load('kernel32.dll');

  const KBD = koffi.struct('LEX_KBDLLHOOKSTRUCT', {
    vkCode: 'uint32_t', scanCode: 'uint32_t', flags: 'uint32_t', time: 'uint32_t', dwExtraInfo: 'uintptr_t',
  });
  const HookProc = koffi.proto('intptr_t __stdcall LexLowLevelKeyboardProc(int nCode, uintptr_t wParam, void *lParam)');
  const SetWindowsHookExW = user32.func('void * __stdcall SetWindowsHookExW(int idHook, LexLowLevelKeyboardProc *lpfn, void *hmod, uint32_t dwThreadId)');
  const CallNextHookEx = user32.func('intptr_t __stdcall CallNextHookEx(void *hhk, int nCode, uintptr_t wParam, void *lParam)');
  const UnhookWindowsHookEx = user32.func('bool __stdcall UnhookWindowsHookEx(void *hhk)');
  const GetAsyncKeyState = user32.func('int16_t __stdcall GetAsyncKeyState(int vKey)');
  const GetModuleHandleW = kernel32.func('void * __stdcall GetModuleHandleW(const char16_t *name)');
  const keybd_event = user32.func('void __stdcall keybd_event(uint8_t bVk, uint8_t bScan, uint32_t dwFlags, uintptr_t dwExtraInfo)');

  const WH_KEYBOARD_LL = 13;
  const WM_KEYDOWN = 0x100, WM_KEYUP = 0x101, WM_SYSKEYDOWN = 0x104, WM_SYSKEYUP = 0x105;
  const VK_1 = 0x31, VK_NUMPAD1 = 0x61, VK_CONTROL = 0x11, VK_MENU = 0x12, VK_SHIFT = 0x10;
  const LLKHF_INJECTED = 0x10;
  const WINDOW_MS = 450;
  const KEYUP = 0x2;

  let lastTap = 0;          // time of the first 1 tap
  let pending = null;       // { vk, timer } – a held-back single Ctrl+1
  let oneDown = false;     // ignore key auto-repeat while 1 is held
  let hook = null;

  const isDown = (vk) => (GetAsyncKeyState(vk) & 0x8000) !== 0;

  // Give a held-back single Ctrl+1 to the program after all.
  function replay() {
    if (!pending) return;
    const { vk } = pending;
    clearTimeout(pending.timer);
    pending = null;
    lastTap = 0;
    const ctrl = isDown(VK_CONTROL);
    if (!ctrl) keybd_event(VK_CONTROL, 0, 0, 0);
    keybd_event(vk, 0, 0, 0);
    keybd_event(vk, 0, KEYUP, 0);
    if (!ctrl) keybd_event(VK_CONTROL, 0, KEYUP, 0);
  }

  const SWALLOW = 1;

  const cb = koffi.register((nCode, wParam, lParam) => {
    try {
      if (nCode === 0) {
        const msg = Number(wParam);
        const k = koffi.decode(lParam, KBD);
        const injected = (k.flags & LLKHF_INJECTED) !== 0;
        const isOne = k.vkCode === VK_1 || k.vkCode === VK_NUMPAD1;
        const isCtrlKey = k.vkCode === VK_CONTROL || k.vkCode === 0xa2 || k.vkCode === 0xa3;
        if (!injected) {
          if (isOne && (msg === WM_KEYDOWN || msg === WM_SYSKEYDOWN)) {
            if (oneDown) return pending ? SWALLOW : CallNextHookEx(hook, nCode, wParam, lParam); // auto-repeat
            oneDown = true;
            const plainCtrl = isDown(VK_CONTROL) && !isDown(VK_MENU) && !isDown(VK_SHIFT);
            if (plainCtrl && pending && k.time - lastTap <= WINDOW_MS) {
              // second tap: it's ours
              clearTimeout(pending.timer);
              pending = null;
              lastTap = 0;
              setTimeout(() => onTrigger(), 30);
              return SWALLOW;
            }
            if (plainCtrl) {
              // first tap: hold it back for a moment
              lastTap = k.time;
              pending = { vk: k.vkCode, timer: setTimeout(replay, WINDOW_MS) };
              return SWALLOW;
            }
          } else if (isOne && (msg === WM_KEYUP || msg === WM_SYSKEYUP)) {
            oneDown = false;
            // the matching key-down is being held back: hold back its key-up too
            if (pending) return SWALLOW;
          } else if ((msg === WM_KEYDOWN || msg === WM_SYSKEYDOWN) && !isCtrlKey && pending) {
            // another key before the second 1: pass the first Ctrl+1 on first
            replay();
          }
        }
      }
    } catch (e) {
      console.error('[lexikon-popup] keyboard hook error:', e.message);
    }
    return CallNextHookEx(hook, nCode, wParam, lParam);
  }, koffi.pointer(HookProc));

  hook = SetWindowsHookExW(WH_KEYBOARD_LL, cb, GetModuleHandleW(null), 0);
  if (!hook) { koffi.unregister(cb); return false; }
  started = true;
  stopImpl = () => {
    if (pending) replay();
    UnhookWindowsHookEx(hook);
    koffi.unregister(cb);
    started = false;
    stopImpl = null;
  };
  return true;
}

function stop() { if (stopImpl) stopImpl(); }
function isRunning() { return started; }

module.exports = { start, stop, isRunning };
