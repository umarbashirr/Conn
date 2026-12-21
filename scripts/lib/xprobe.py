"""Read and drive the X display in $DISPLAY for scripts/overlays-live.mjs.

  stack <xid>...   the given windows in stacking order, bottom first, as JSON
  focus            the window with the X input focus
  shape <xid>      the window's bounding shape rectangles, as JSON
  key <keysym>...  press a chord through XTest (Control_L Alt_L o)
  shot <out.png>   the whole screen as a PNG (needs Pillow)
  watch <seconds>  the _NET_WM_STATE requests windows send the window
                   manager in that time, as JSON lines

Only for a hidden display a test booted: on a real one it would press keys
for the person.
"""
import ctypes
import json
import sys
import time

x11 = ctypes.cdll.LoadLibrary('libX11.so.6')
x11.XOpenDisplay.restype = ctypes.c_void_p
x11.XDefaultRootWindow.restype = ctypes.c_ulong
x11.XStringToKeysym.restype = ctypes.c_ulong
x11.XGetImage.restype = ctypes.c_void_p
d = x11.XOpenDisplay(None)
if not d:
    sys.exit('cannot open the X display in $DISPLAY')
d = ctypes.c_void_p(d)
cmd, args = sys.argv[1], sys.argv[2:]


class XRectangle(ctypes.Structure):
    _fields_ = [('x', ctypes.c_short), ('y', ctypes.c_short), ('width', ctypes.c_ushort), ('height', ctypes.c_ushort)]


class XImage(ctypes.Structure):
    _fields_ = [('width', ctypes.c_int), ('height', ctypes.c_int), ('xoffset', ctypes.c_int), ('format', ctypes.c_int),
                ('data', ctypes.c_void_p), ('byte_order', ctypes.c_int), ('bitmap_unit', ctypes.c_int),
                ('bitmap_bit_order', ctypes.c_int), ('bitmap_pad', ctypes.c_int), ('depth', ctypes.c_int),
                ('bytes_per_line', ctypes.c_int), ('bits_per_pixel', ctypes.c_int)]


if cmd == 'stack':
    root, parent = ctypes.c_ulong(), ctypes.c_ulong()
    kids, n = ctypes.POINTER(ctypes.c_ulong)(), ctypes.c_uint()
    x11.XQueryTree(d, ctypes.c_ulong(x11.XDefaultRootWindow(d)), ctypes.byref(root), ctypes.byref(parent), ctypes.byref(kids), ctypes.byref(n))
    want = {int(a, 0) for a in args}
    print(json.dumps([hex(kids[i]) for i in range(n.value) if kids[i] in want]))
elif cmd == 'focus':
    focus, revert = ctypes.c_ulong(), ctypes.c_int()
    x11.XGetInputFocus(d, ctypes.byref(focus), ctypes.byref(revert))
    print(json.dumps(hex(focus.value)))
elif cmd == 'shape':
    xext = ctypes.cdll.LoadLibrary('libXext.so.6')
    xext.XShapeGetRectangles.restype = ctypes.POINTER(XRectangle)
    count, order = ctypes.c_int(), ctypes.c_int()
    rects = xext.XShapeGetRectangles(d, ctypes.c_ulong(int(args[0], 0)), 0, ctypes.byref(count), ctypes.byref(order))
    print(json.dumps([{'x': rects[i].x, 'y': rects[i].y, 'width': rects[i].width, 'height': rects[i].height} for i in range(count.value)]))
elif cmd == 'key':
    xtst = ctypes.cdll.LoadLibrary('libXtst.so.6')
    codes = [x11.XKeysymToKeycode(d, ctypes.c_ulong(x11.XStringToKeysym(k.encode()))) for k in args]
    for c in codes:
        xtst.XTestFakeKeyEvent(d, c, True, 0)
        x11.XFlush(d)
        time.sleep(0.03)
    for c in reversed(codes):
        xtst.XTestFakeKeyEvent(d, c, False, 0)
        x11.XFlush(d)
        time.sleep(0.03)
elif cmd == 'shot':
    from PIL import Image
    w, h = x11.XDisplayWidth(d, 0), x11.XDisplayHeight(d, 0)
    img = ctypes.cast(x11.XGetImage(d, ctypes.c_ulong(x11.XDefaultRootWindow(d)), 0, 0, w, h, ctypes.c_ulong(0xffffffff), 2), ctypes.POINTER(XImage)).contents
    raw = ctypes.string_at(img.data, img.bytes_per_line * img.height)
    Image.frombuffer('RGB', (w, h), raw, 'raw', 'BGRX', img.bytes_per_line, 1).save(args[0])
    print(json.dumps(args[0]))
elif cmd == 'watch':
    # A client asks the window manager for a state (above, sticky, skip
    # taskbar) with a ClientMessage to the root window; selecting
    # SubstructureNotify there is enough to see it go past.
    class XClientMessageEvent(ctypes.Structure):
        _fields_ = [('type', ctypes.c_int), ('serial', ctypes.c_ulong), ('send_event', ctypes.c_int), ('display', ctypes.c_void_p),
                    ('window', ctypes.c_ulong), ('message_type', ctypes.c_ulong), ('format', ctypes.c_int), ('l', ctypes.c_long * 5)]

    class XEvent(ctypes.Union):
        _fields_ = [('type', ctypes.c_int), ('xclient', XClientMessageEvent), ('pad', ctypes.c_long * 24)]
    x11.XInternAtom.restype = ctypes.c_ulong
    x11.XGetAtomName.restype = ctypes.c_void_p
    state = x11.XInternAtom(d, b'_NET_WM_STATE', False)
    name = lambda a: ctypes.string_at(x11.XGetAtomName(d, ctypes.c_ulong(a))).decode() if a else None
    x11.XSelectInput(d, ctypes.c_ulong(x11.XDefaultRootWindow(d)), ctypes.c_long(1 << 19))
    x11.XFlush(d)
    print(json.dumps('watching'), flush=True)
    end = time.time() + float(args[0])
    ev = XEvent()
    while time.time() < end:
        while x11.XPending(d):
            x11.XNextEvent(d, ctypes.byref(ev))
            if ev.type == 33 and ev.xclient.message_type == state:
                l = ev.xclient.l
                print(json.dumps({'window': hex(ev.xclient.window), 'action': ['remove', 'add', 'toggle'][l[0]] if 0 <= l[0] <= 2 else l[0],
                                  'states': [n for n in (name(l[1]), name(l[2])) if n]}), flush=True)
        time.sleep(0.02)
else:
    sys.exit(f'unknown command {cmd}')
x11.XCloseDisplay(d)
