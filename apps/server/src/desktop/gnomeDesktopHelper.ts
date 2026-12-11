/**
 * Private fork: Linux (GNOME, Wayland or X11) desktop capture and input helper.
 *
 * Run with `python3 -I -c <source>`. It opens a Mutter RemoteDesktop session with a linked
 * ScreenCast of the primary monitor (no consent dialog: Mutter trusts the user's own session bus),
 * encodes frames from the PipeWire stream to JPEG with GStreamer and injects input through the
 * same session. The session ends when this process exits, which also releases held input.
 *
 * stdout: messages of `[u8 type][u32 big-endian length][payload]`.
 *   1 = JSON info `{ "width", "height" }` (logical stream size), 2 = JPEG frame, 3 = JSON error.
 * stdin: one JSON object per line, see `handle` below.
 */
export const GNOME_DESKTOP_HELPER_SOURCE = String.raw`
import json, os, struct, sys, time
try:
    import gi
    gi.require_version('Gst', '1.0')
    from gi.repository import Gst, GLib, Gio
except Exception as error:
    payload = json.dumps({"code": "missing-dependencies", "message": "Install python3-gi and GStreamer (gir1.2-gstreamer-1.0, gstreamer1.0-pipewire) for remote desktop: " + str(error)}).encode()
    sys.stdout.buffer.write(struct.pack('>BI', 3, len(payload)) + payload)
    sys.stdout.buffer.flush()
    sys.exit(2)

out = sys.stdout.buffer
def send(kind, payload):
    out.write(struct.pack('>BI', kind, len(payload)))
    out.write(payload)
    out.flush()

def fail(code, message):
    send(3, json.dumps({"code": code, "message": message}).encode())
    sys.exit(3)

Gst.init(None)
RD = 'org.gnome.Mutter.RemoteDesktop'
SC = 'org.gnome.Mutter.ScreenCast'
try:
    bus = Gio.bus_get_sync(Gio.BusType.SESSION)
except Exception as error:
    fail('no-session', 'No desktop session bus is reachable: ' + str(error))

def call(dest, path, iface, method, args=None, rtype=None):
    return bus.call_sync(dest, path, iface, method, args,
                         GLib.VariantType(rtype) if rtype else None,
                         Gio.DBusCallFlags.NONE, 10000, None)

try:
    rd_path = call(RD, '/org/gnome/Mutter/RemoteDesktop', RD, 'CreateSession', None, '(o)').unpack()[0]
    session_id = call(RD, rd_path, 'org.freedesktop.DBus.Properties', 'Get',
                      GLib.Variant('(ss)', (RD + '.Session', 'SessionId')), '(v)').unpack()[0]
    sc_path = call(SC, '/org/gnome/Mutter/ScreenCast', SC, 'CreateSession',
                   GLib.Variant('(a{sv})', ({'remote-desktop-session-id': GLib.Variant('s', session_id)},)),
                   '(o)').unpack()[0]
    stream_path = call(SC, sc_path, SC + '.Session', 'RecordMonitor',
                       GLib.Variant('(sa{sv})', ('', {'cursor-mode': GLib.Variant('u', 1)})),
                       '(o)').unpack()[0]
except Exception as error:
    fail('unsupported-desktop', 'This desktop does not offer GNOME remote desktop (Mutter) over D-Bus: ' + str(error))

loop = GLib.MainLoop()
state = {"node": None, "pipeline": None, "last": 0.0, "width": 0, "height": 0,
         "fps": 10.0, "maxWidth": 1280, "quality": 60}
held_keys = set()
held_buttons = set()

def on_stream_added(_conn, _sender, _path, _iface, _signal, params, *_):
    state["node"] = params.unpack()[0]
    if state["pipeline"] is None:
        start_pipeline()

bus.signal_subscribe(None, SC + '.Stream', 'PipeWireStreamAdded', stream_path, None,
                     Gio.DBusSignalFlags.NONE, on_stream_added)

def on_closed(*_):
    loop.quit()

bus.signal_subscribe(None, RD + '.Session', 'Closed', rd_path, None, Gio.DBusSignalFlags.NONE, on_closed)

try:
    call(RD, rd_path, RD + '.Session', 'Start')
    params = call(SC, stream_path, 'org.freedesktop.DBus.Properties', 'Get',
                  GLib.Variant('(ss)', (SC + '.Stream', 'Parameters')), '(v)').unpack()[0]
    state["width"], state["height"] = params.get('size', (0, 0))
except Exception as error:
    fail('start-failed', 'Could not start the remote desktop session: ' + str(error))

def send_info():
    send(1, json.dumps({"width": state["width"], "height": state["height"]}).encode())

def on_sample(sink):
    sample = sink.emit('pull-sample')
    if sample is None:
        return Gst.FlowReturn.OK
    now = time.monotonic()
    if now - state["last"] < 1.0 / state["fps"]:
        return Gst.FlowReturn.OK
    state["last"] = now
    buffer = sample.get_buffer()
    ok, info = buffer.map(Gst.MapFlags.READ)
    if ok:
        try:
            send(2, bytes(info.data))
        except BrokenPipeError:
            loop.quit()
        finally:
            buffer.unmap(info)
    return Gst.FlowReturn.OK

def start_pipeline():
    if state["node"] is None:
        return
    old = state["pipeline"]
    if old is not None:
        old.set_state(Gst.State.NULL)
    width = int(state["maxWidth"])
    scale = '' if width <= 0 or width >= state["width"] else (
        ' ! videoscale ! video/x-raw,width=%d,pixel-aspect-ratio=1/1' % (width - width % 2))
    description = (
        'pipewiresrc path=%d always-copy=true keepalive-time=1000 ! videoconvert%s'
        ' ! jpegenc quality=%d ! appsink name=sink emit-signals=true max-buffers=1 drop=true sync=false'
        % (state["node"], scale, int(state["quality"])))
    pipeline = Gst.parse_launch(description)
    pipeline.get_by_name('sink').connect('new-sample', on_sample)
    pipeline.set_state(Gst.State.PLAYING)
    state["pipeline"] = pipeline
    send_info()

BUTTONS = {"left": 0x110, "right": 0x111, "middle": 0x112, "back": 0x113, "forward": 0x114}
NAMED_KEYS = {
    "Enter": 0xff0d, "Backspace": 0xff08, "Tab": 0xff09, "Escape": 0xff1b, "Delete": 0xffff,
    "Home": 0xff50, "End": 0xff57, "PageUp": 0xff55, "PageDown": 0xff56, "Insert": 0xff63,
    "ArrowLeft": 0xff51, "ArrowUp": 0xff52, "ArrowRight": 0xff53, "ArrowDown": 0xff54,
    "Shift": 0xffe1, "Control": 0xffe3, "Alt": 0xffe9, "AltGraph": 0xfe03, "Meta": 0xffeb,
    "OS": 0xffeb, "Super": 0xffeb, "CapsLock": 0xffe5, "NumLock": 0xff7f, "ScrollLock": 0xff14,
    "ContextMenu": 0xff67, "PrintScreen": 0xff61, "Pause": 0xff13, " ": 0x20, "Spacebar": 0x20,
}
for index in range(1, 25):
    NAMED_KEYS["F%d" % index] = 0xffbe + index - 1

def keysym_for(key):
    if not isinstance(key, str) or not key:
        return None
    if key in NAMED_KEYS:
        return NAMED_KEYS[key]
    if len(key) == 1:
        code = ord(key)
        if code == 0x0a or code == 0x0d:
            return 0xff0d
        return code if 0x20 <= code <= 0xff else 0x01000000 + code
    return None

def rd(method, args):
    try:
        call(RD, rd_path, RD + '.Session', method, args)
    except Exception as error:
        sys.stderr.write('input %s failed: %s\n' % (method, error))

def key(keysym, down):
    if down:
        held_keys.add(keysym)
    else:
        held_keys.discard(keysym)
    rd('NotifyKeyboardKeysym', GLib.Variant('(ub)', (keysym, down)))

def button(code, down):
    if down:
        held_buttons.add(code)
    else:
        held_buttons.discard(code)
    rd('NotifyPointerButton', GLib.Variant('(ib)', (code, down)))

def release_all():
    for keysym in list(held_keys):
        key(keysym, False)
    for code in list(held_buttons):
        button(code, False)

def clamp(value, low, high):
    return max(low, min(high, value))

def handle(message):
    kind = message.get('t')
    if kind == 'move':
        x = clamp(float(message.get('x', 0)), 0.0, 1.0) * max(state["width"] - 1, 0)
        y = clamp(float(message.get('y', 0)), 0.0, 1.0) * max(state["height"] - 1, 0)
        rd('NotifyPointerMotionAbsolute', GLib.Variant('(sdd)', (stream_path, x, y)))
    elif kind == 'button':
        code = BUTTONS.get(message.get('button'))
        if code is not None:
            button(code, bool(message.get('down')))
    elif kind == 'scroll':
        for axis, field in ((0, 'dy'), (1, 'dx')):
            steps = int(clamp(int(message.get(field, 0)), -50, 50))
            if steps:
                rd('NotifyPointerAxisDiscrete', GLib.Variant('(ui)', (axis, steps)))
    elif kind == 'key':
        keysym = keysym_for(message.get('key'))
        if keysym is not None:
            key(keysym, bool(message.get('down')))
    elif kind == 'text':
        for char in str(message.get('text', ''))[:2000]:
            keysym = keysym_for(char)
            if keysym is not None:
                key(keysym, True)
                key(keysym, False)
    elif kind == 'release':
        release_all()
    elif kind == 'config':
        changed = False
        for field, low, high in (('fps', 1, 30), ('maxWidth', 0, 7680), ('quality', 10, 95)):
            if field in message:
                value = clamp(float(message[field]), low, high)
                if value != state[field]:
                    state[field] = value
                    changed = changed or field != 'fps'
        if changed:
            start_pipeline()

pending = b''
def on_stdin(source, condition):
    global pending
    if condition & (GLib.IOCondition.HUP | GLib.IOCondition.ERR):
        data = b''
    else:
        data = os.read(source, 65536)
    if not data:
        release_all()
        loop.quit()
        return False
    pending += data
    while b'\n' in pending:
        line, pending = pending.split(b'\n', 1)
        if not line.strip():
            continue
        try:
            message = json.loads(line)
        except ValueError:
            continue
        if isinstance(message, dict):
            handle(message)
    return True

GLib.io_add_watch(0, GLib.IOCondition.IN | GLib.IOCondition.HUP | GLib.IOCondition.ERR, on_stdin)
loop.run()
release_all()
if state["pipeline"] is not None:
    state["pipeline"].set_state(Gst.State.NULL)
try:
    call(RD, rd_path, RD + '.Session', 'Stop')
except Exception:
    pass
`;
