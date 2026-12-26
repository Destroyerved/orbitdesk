// KeyboardEvent.code (physical key) -> [Windows virtual-key code, extended?]
// Using physical codes keeps the remote keyboard layout-independent: the host's
// own layout decides which character a key produces.

const map = {
  Escape: [0x1b], F1: [0x70], F2: [0x71], F3: [0x72], F4: [0x73], F5: [0x74], F6: [0x75],
  F7: [0x76], F8: [0x77], F9: [0x78], F10: [0x79], F11: [0x7a], F12: [0x7b],
  F13: [0x7c], F14: [0x7d], F15: [0x7e], F16: [0x7f],
  Backquote: [0xc0], Minus: [0xbd], Equal: [0xbb], Backspace: [0x08], Tab: [0x09],
  BracketLeft: [0xdb], BracketRight: [0xdd], Backslash: [0xdc], CapsLock: [0x14],
  Semicolon: [0xba], Quote: [0xde], Enter: [0x0d], Comma: [0xbc], Period: [0xbe], Slash: [0xbf],
  IntlBackslash: [0xe2], IntlRo: [0xc1], IntlYen: [0xdc],
  ShiftLeft: [0xa0], ShiftRight: [0xa1], ControlLeft: [0xa2], ControlRight: [0xa3, 1],
  AltLeft: [0xa4], AltRight: [0xa5, 1], MetaLeft: [0x5b, 1], MetaRight: [0x5c, 1], ContextMenu: [0x5d, 1],
  Space: [0x20],
  PrintScreen: [0x2c, 1], ScrollLock: [0x91], Pause: [0x13],
  Insert: [0x2d, 1], Delete: [0x2e, 1], Home: [0x24, 1], End: [0x23, 1], PageUp: [0x21, 1], PageDown: [0x22, 1],
  ArrowUp: [0x26, 1], ArrowDown: [0x28, 1], ArrowLeft: [0x25, 1], ArrowRight: [0x27, 1],
  NumLock: [0x90, 1], NumpadDivide: [0x6f, 1], NumpadMultiply: [0x6a], NumpadSubtract: [0x6d],
  NumpadAdd: [0x6b], NumpadEnter: [0x0d, 1], NumpadDecimal: [0x6e],
  Numpad0: [0x60], Numpad1: [0x61], Numpad2: [0x62], Numpad3: [0x63], Numpad4: [0x64],
  Numpad5: [0x65], Numpad6: [0x66], Numpad7: [0x67], Numpad8: [0x68], Numpad9: [0x69],
  AudioVolumeMute: [0xad, 1], AudioVolumeDown: [0xae, 1], AudioVolumeUp: [0xaf, 1],
  MediaTrackNext: [0xb0, 1], MediaTrackPrevious: [0xb1, 1], MediaStop: [0xb2, 1], MediaPlayPause: [0xb3, 1],
  BrowserBack: [0xa6, 1], BrowserForward: [0xa7, 1], BrowserRefresh: [0xa8, 1], BrowserHome: [0xac, 1],
};

for (let i = 0; i < 26; i++) map['Key' + String.fromCharCode(65 + i)] = [65 + i];
for (let i = 0; i < 10; i++) map['Digit' + i] = [48 + i];

module.exports = function codeToVk(code) {
  const m = Object.hasOwn(map, code) ? map[code] : null;
  return m ? { vk: m[0], ext: !!m[1] } : null;
};
module.exports.codes = Object.keys(map);
