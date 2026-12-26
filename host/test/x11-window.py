"""Opens a window on an X11 desktop and prints what arrives in it, for input-linux.test.js."""
import ctypes
import ctypes.util

X = ctypes.CDLL('libX11.so.6')
D = ctypes.c_void_p
W = ctypes.c_ulong
X.XOpenDisplay.restype = D
for name, args in {
    'XDefaultRootWindow': [D], 'XMapRaised': [D, W], 'XSelectInput': [D, W, ctypes.c_long], 'XNextEvent': [D, ctypes.c_void_p],
    'XSetInputFocus': [D, W, ctypes.c_int, ctypes.c_ulong], 'XSync': [D, ctypes.c_int], 'XRefreshKeyboardMapping': [ctypes.c_void_p],
    'XLookupString': [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int, ctypes.POINTER(ctypes.c_ulong), ctypes.c_void_p],
    'XCreateSimpleWindow': [D, W] + [ctypes.c_int] * 2 + [ctypes.c_uint] * 3 + [ctypes.c_ulong] * 2,
}.items():
    getattr(X, name).argtypes = args
X.XDefaultRootWindow.restype = W
X.XCreateSimpleWindow.restype = W


class Event(ctypes.Structure):  # XKeyEvent, XButtonEvent and XMotionEvent start the same way
    _fields_ = [('type', ctypes.c_int), ('serial', ctypes.c_ulong), ('sent', ctypes.c_int), ('display', D), ('window', W), ('root', W), ('sub', W),
                ('time', ctypes.c_ulong), ('x', ctypes.c_int), ('y', ctypes.c_int), ('x_root', ctypes.c_int), ('y_root', ctypes.c_int),
                ('state', ctypes.c_uint), ('detail', ctypes.c_uint), ('same', ctypes.c_int), ('pad', ctypes.c_long * 24)]


d = X.XOpenDisplay(None)
w = X.XCreateSimpleWindow(d, X.XDefaultRootWindow(d), 0, 0, 800, 600, 0, 0, 0xffffff)
X.XSelectInput(d, w, 1 | 2 | 4 | 8 | 64 | 0x8000)  # keys, buttons, movement, exposure
X.XMapRaised(d, w)
e = Event()
while True:
    X.XNextEvent(d, ctypes.byref(e))
    if e.type == 12:  # visible
        X.XSetInputFocus(d, w, 1, 0)
        X.XSync(d, 0)
        print('OPEN', flush=True)
    elif e.type == 34:
        X.XRefreshKeyboardMapping(ctypes.byref(e))
    elif e.type in (2, 3):
        sym = ctypes.c_ulong()
        X.XLookupString(ctypes.byref(e), ctypes.create_string_buffer(8), 8, ctypes.byref(sym), None)
        s = sym.value
        print('down' if e.type == 2 else 'up', chr(s - 0x01000000) if s >= 0x01000000 else chr(s) if s < 0x100 else hex(s), flush=True)
    elif e.type in (4, 5):
        print('press' if e.type == 4 else 'release', e.detail, e.x_root, e.y_root, flush=True)
    elif e.type == 6:
        print('move', e.x_root, e.y_root, flush=True)
