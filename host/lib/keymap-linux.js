// KeyboardEvent.code (physical key) -> X11 keycode, which is the kernel's key number plus 8.
// Like keymap.js for Windows, this leaves the layout to the computer itself.

const evdev = {
  Escape: 1, Minus: 12, Equal: 13, Backspace: 14, Tab: 15, BracketLeft: 26, BracketRight: 27, Enter: 28,
  ControlLeft: 29, Semicolon: 39, Quote: 40, Backquote: 41, ShiftLeft: 42, Backslash: 43, Comma: 51, Period: 52,
  Slash: 53, ShiftRight: 54, NumpadMultiply: 55, AltLeft: 56, Space: 57, CapsLock: 58,
  F1: 59, F2: 60, F3: 61, F4: 62, F5: 63, F6: 64, F7: 65, F8: 66, F9: 67, F10: 68, F11: 87, F12: 88,
  F13: 183, F14: 184, F15: 185, F16: 186,
  NumLock: 69, ScrollLock: 70, Numpad7: 71, Numpad8: 72, Numpad9: 73, NumpadSubtract: 74, Numpad4: 75, Numpad5: 76,
  Numpad6: 77, NumpadAdd: 78, Numpad1: 79, Numpad2: 80, Numpad3: 81, Numpad0: 82, NumpadDecimal: 83,
  IntlBackslash: 86, IntlRo: 89, IntlYen: 124, NumpadEnter: 96, ControlRight: 97, NumpadDivide: 98, PrintScreen: 99,
  AltRight: 100, Home: 102, ArrowUp: 103, PageUp: 104, ArrowLeft: 105, ArrowRight: 106, End: 107, ArrowDown: 108,
  PageDown: 109, Insert: 110, Delete: 111, AudioVolumeMute: 113, AudioVolumeDown: 114, AudioVolumeUp: 115,
  Pause: 119, MetaLeft: 125, MetaRight: 126, ContextMenu: 127,
  MediaTrackNext: 163, MediaPlayPause: 164, MediaTrackPrevious: 165, MediaStop: 166,
  BrowserBack: 158, BrowserForward: 159, BrowserRefresh: 173, BrowserHome: 172,
};
[...'1234567890'].forEach((c, i) => { evdev['Digit' + c] = 2 + i; });
[...'QWERTYUIOP'].forEach((c, i) => { evdev['Key' + c] = 16 + i; });
[...'ASDFGHJKL'].forEach((c, i) => { evdev['Key' + c] = 30 + i; });
[...'ZXCVBNM'].forEach((c, i) => { evdev['Key' + c] = 44 + i; });

module.exports = function codeToKeycode(code) {
  return Object.hasOwn(evdev, code) ? { vk: evdev[code] + 8, ext: false } : null;
};
module.exports.codes = Object.keys(evdev);
