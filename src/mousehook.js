// Global Ctrl+double-click detector (Windows), via a low-level mouse hook.
// The hook runs on Electron's main thread, which already pumps Windows
// messages, so no extra thread or native build is needed (koffi FFI).
//
// The callback must return fast (Windows drops slow hooks), so it only
// records the click and hands the real work to setTimeout.

let started = false;
let hookHandle = null;
let callbackPtr = null;

function start(onCtrlDoubleClick) {
  if (started || process.platform !== 'win32') return false;
  let koffi;
  try { koffi = require('koffi'); } catch { return false; }

  const user32 = koffi.load('user32.dll');
  const kernel32 = koffi.load('kernel32.dll');

  const POINT = koffi.struct('LEX_POINT', { x: 'int32_t', y: 'int32_t' });
  const MSLLHOOKSTRUCT = koffi.struct('LEX_MSLLHOOKSTRUCT', {
    pt: POINT, mouseData: 'uint32_t', flags: 'uint32_t', time: 'uint32_t', dwExtraInfo: 'uintptr_t',
  });
  const HookProc = koffi.proto('intptr_t __stdcall LexLowLevelMouseProc(int nCode, uintptr_t wParam, void *lParam)');

  const SetWindowsHookExW = user32.func('void * __stdcall SetWindowsHookExW(int idHook, LexLowLevelMouseProc *lpfn, void *hmod, uint32_t dwThreadId)');
  const CallNextHookEx = user32.func('intptr_t __stdcall CallNextHookEx(void *hhk, int nCode, uintptr_t wParam, void *lParam)');
  const UnhookWindowsHookEx = user32.func('bool __stdcall UnhookWindowsHookEx(void *hhk)');
  const GetAsyncKeyState = user32.func('int16_t __stdcall GetAsyncKeyState(int vKey)');
  const GetDoubleClickTime = user32.func('uint32_t __stdcall GetDoubleClickTime()');
  const GetSystemMetrics = user32.func('int __stdcall GetSystemMetrics(int nIndex)');
  const GetModuleHandleW = kernel32.func('void * __stdcall GetModuleHandleW(const char16_t *name)');

  const WH_MOUSE_LL = 14;
  const WM_LBUTTONDOWN = 0x0201;
  const VK_CONTROL = 0x11;
  const LLMHF_INJECTED = 0x1;

  const dblTime = GetDoubleClickTime() || 500;
  const dx = Math.max(4, GetSystemMetrics(36)); // SM_CXDOUBLECLK
  const dy = Math.max(4, GetSystemMetrics(37)); // SM_CYDOUBLECLK

  let last = null;

  callbackPtr = koffi.register((nCode, wParam, lParam) => {
    try {
      if (nCode === 0 && Number(wParam) === WM_LBUTTONDOWN) {
        const info = koffi.decode(lParam, MSLLHOOKSTRUCT);
        const injected = (info.flags & LLMHF_INJECTED) !== 0;
        const ctrl = (GetAsyncKeyState(VK_CONTROL) & 0x8000) !== 0;
        if (!injected && ctrl) {
          if (last && info.time - last.time <= dblTime &&
              Math.abs(info.pt.x - last.x) <= dx && Math.abs(info.pt.y - last.y) <= dy) {
            last = null;
            // Let the app under the mouse finish selecting the word first.
            setTimeout(() => onCtrlDoubleClick(), 160);
          } else {
            last = { time: info.time, x: info.pt.x, y: info.pt.y };
          }
        } else {
          last = null;
        }
      }
    } catch (e) {
      console.error('[lexikon-popup] mouse hook error:', e.message);
    }
    return CallNextHookEx(hookHandle, nCode, wParam, lParam);
  }, koffi.pointer(HookProc));

  hookHandle = SetWindowsHookExW(WH_MOUSE_LL, callbackPtr, GetModuleHandleW(null), 0);
  if (!hookHandle) {
    koffi.unregister(callbackPtr);
    callbackPtr = null;
    return false;
  }
  started = true;
  stop.impl = () => {
    UnhookWindowsHookEx(hookHandle);
    koffi.unregister(callbackPtr);
    hookHandle = null;
    callbackPtr = null;
    started = false;
  };
  return true;
}

function stop() {
  if (stop.impl) stop.impl();
  stop.impl = null;
}

function isRunning() {
  return started;
}

module.exports = { start, stop, isRunning };
