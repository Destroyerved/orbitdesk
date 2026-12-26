#!/usr/bin/env python3
"""OrbitDesk input helper for Linux. Reads one command per line from stdin and replays it on
the X11 desktop with the XTEST extension. Started (and restarted) by the host app only.

  M <x> <y>               move to a position on the whole desktop, in pixels
  B <button> <1|0>        button down/up  (0=left 1=middle 2=right 3=back 4=forward)
  W <dy> <dx>             wheel (120 = one notch)
  K <keycode> <1|0> <_>   key down/up, by its X11 keycode
  U <codepoint>           type a character, whatever the keyboard layout is
  R                       release everything that is held down
  Q                       quit

It only uses the libraries every X11 desktop has, so nothing has to be installed for it.
"""
import ctypes
import sys
import time

try:
    X = ctypes.CDLL('libX11.so.6')
    T = ctypes.CDLL('libXtst.so.6')
except OSError as err:
    sys.exit(f'NO-X11 {err}')

Display = ctypes.c_void_p
KeySym = ctypes.c_ulong
X.XOpenDisplay.restype = Display
X.XOpenDisplay.argtypes = [ctypes.c_char_p]
X.XFlush.argtypes = [Display]
X.XSync.argtypes = [Display, ctypes.c_int]
X.XKeysymToKeycode.argtypes = [Display, KeySym]
X.XKeysymToKeycode.restype = ctypes.c_ubyte
X.XkbKeycodeToKeysym.argtypes = [Display, ctypes.c_ubyte, ctypes.c_uint, ctypes.c_uint]
X.XkbKeycodeToKeysym.restype = KeySym
X.XkbGetState.argtypes = [Display, ctypes.c_uint, ctypes.c_char_p]
X.XDisplayKeycodes.argtypes = [Display, ctypes.POINTER(ctypes.c_int), ctypes.POINTER(ctypes.c_int)]
X.XGetKeyboardMapping.argtypes = [Display, ctypes.c_ubyte, ctypes.c_int, ctypes.POINTER(ctypes.c_int)]
X.XGetKeyboardMapping.restype = ctypes.POINTER(KeySym)
X.XChangeKeyboardMapping.argtypes = [Display, ctypes.c_int, ctypes.c_int, ctypes.POINTER(KeySym), ctypes.c_int]
X.XFree.argtypes = [ctypes.c_void_p]
T.XTestQueryExtension.argtypes = [Display] + [ctypes.POINTER(ctypes.c_int)] * 4
T.XTestFakeMotionEvent.argtypes = [Display, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_ulong]
T.XTestFakeButtonEvent.argtypes = [Display, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]
T.XTestFakeKeyEvent.argtypes = [Display, ctypes.c_uint, ctypes.c_int, ctypes.c_ulong]

SHIFT = 50  # X11 keycode of the left Shift key
BUTTONS = {0: 1, 1: 2, 2: 3, 3: 8, 4: 9}

dpy = X.XOpenDisplay(None)
if not dpy:
    sys.exit('NO-X11 There is no X11 desktop to control.')
n = [ctypes.c_int() for _ in range(4)]
if not T.XTestQueryExtension(dpy, *map(ctypes.byref, n)):
    sys.exit('NO-X11 This desktop does not let programs move the mouse or type.')

held_keys, held_buttons = set(), set()
wheel = [0, 0]


def key(code, down):
    if not 8 <= code <= 255:
        return
    if down and code in held_keys:
        return  # the desktop repeats a held key by itself
    (held_keys.add if down else held_keys.discard)(code)
    T.XTestFakeKeyEvent(dpy, code, int(down), 0)


def button(b, down):
    if b in BUTTONS:
        (held_buttons.add if down else held_buttons.discard)(b)
        T.XTestFakeButtonEvent(dpy, BUTTONS[b], int(down), 0)


def scroll(dy, dx):
    # The wheel is a button here, pressed once per notch, so smaller steps are added up.
    for i, (amount, forward, back) in enumerate(((dy, 4, 5), (dx, 7, 6))):
        if amount * wheel[i] < 0:
            wheel[i] = 0
        wheel[i] += amount
        while abs(wheel[i]) >= 120:
            b = forward if wheel[i] > 0 else back
            wheel[i] -= 120 if wheel[i] > 0 else -120
            T.XTestFakeButtonEvent(dpy, b, 1, 0)
            T.XTestFakeButtonEvent(dpy, b, 0, 0)


def free_keycodes():
    """Keys that this keyboard doesn't have. They are lent to characters it can't type."""
    low, high, per = ctypes.c_int(), ctypes.c_int(), ctypes.c_int()
    X.XDisplayKeycodes(dpy, ctypes.byref(low), ctypes.byref(high))
    table = X.XGetKeyboardMapping(dpy, low.value, high.value - low.value + 1, ctypes.byref(per))
    free = [low.value + i for i in range(high.value - low.value + 1)
            if not any(table[i * per.value + j] for j in range(per.value))]
    X.XFree(table)
    return free[-10:]


spare = free_keycodes()
lent = {}  # character -> spare keycode, the one used longest ago first


def lend(code, keysym):
    X.XChangeKeyboardMapping(dpy, code, 2, (KeySym * 2)(keysym, keysym), 1)
    X.XSync(dpy, 0)


def type_character(cp):
    if cp < 0x20 or 0x7f <= cp < 0xa0:
        return
    keysym = cp if cp < 0x100 else 0x01000000 | cp
    state = ctypes.create_string_buffer(64)
    X.XkbGetState(dpy, 0x100, state)
    group, caps = state.raw[0], state.raw[9] & 2
    code = X.XKeysymToKeycode(dpy, keysym)
    if code and code not in lent.values():
        for level in (0, 1):
            if X.XkbKeycodeToKeysym(dpy, code, group, level) == keysym:
                shift = bool(level) != bool(caps and chr(cp).isalpha())
                if shift:
                    T.XTestFakeKeyEvent(dpy, SHIFT, 1, 0)
                T.XTestFakeKeyEvent(dpy, code, 1, 0)
                T.XTestFakeKeyEvent(dpy, code, 0, 0)
                if shift:
                    T.XTestFakeKeyEvent(dpy, SHIFT, 0, 0)
                return
    if not spare:
        return
    if cp in lent:
        code = lent.pop(cp)
    else:
        code = spare[len(lent)] if len(lent) < len(spare) else lent.pop(next(iter(lent)))
        lend(code, keysym)
        time.sleep(0.03)  # programs need a moment to learn what the key now means
    lent[cp] = code
    T.XTestFakeKeyEvent(dpy, code, 1, 0)
    T.XTestFakeKeyEvent(dpy, code, 0, 0)


def release_all():
    for code in list(held_keys):
        key(code, False)
    for b in list(held_buttons):
        button(b, False)


def main():
    print('READY', flush=True)
    for line in sys.stdin:
        p = line.split()
        try:
            if p[0] == 'M':
                T.XTestFakeMotionEvent(dpy, -1, int(p[1]), int(p[2]), 0)
            elif p[0] == 'B':
                button(int(p[1]), p[2] == '1')
            elif p[0] == 'W':
                scroll(int(p[1]), int(p[2]))
            elif p[0] == 'K':
                key(int(p[1]), p[2] == '1')
            elif p[0] == 'U':
                type_character(int(p[1]))
            elif p[0] == 'R':
                release_all()
            elif p[0] == 'Q':
                break
            X.XFlush(dpy)
        except (IndexError, ValueError):
            pass
    release_all()
    for code in lent.values():
        lend(code, 0)
    X.XSync(dpy, 0)


main()
