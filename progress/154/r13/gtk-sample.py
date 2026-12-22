"""GTK fixture. Emits independent application events. No synthetic input."""
import gi,sys,os,json,hashlib
from pathlib import Path
gi.require_version('Gtk','3.0')
from gi.repository import Gtk,Gdk
import cairo
tag=sys.argv[1]
log=Path('events-'+tag+'.jsonl')
def event(**data):
    with log.open('a') as f:
        f.write(json.dumps(data)+'\n')
Gtk.Window.set_default_icon_name('accessories-text-editor')
w=Gtk.Window(title='Coffee Lab')
w.set_default_size(456,305)
w.move(65 if tag=='Delta' else 665,120)
w.connect('destroy',lambda *_:Gtk.main_quit())
box=Gtk.Box(orientation=Gtk.Orientation.VERTICAL,spacing=12)
box.set_border_width(18)
w.add(box)
def add(c,exp=False):box.pack_start(c,exp,exp,0)
add(Gtk.Label(label='Station '+tag))
e=Gtk.Entry()
e.get_accessible().set_name('Note')
e.connect('changed',lambda field:event(change=hashlib.sha256(field.get_text().encode()).hexdigest()))
add(e)
b=Gtk.Button(label='Commit once')
add(b)
counter=Gtk.Label(label='Committed 0')
add(counter)
n=0
def commit(_):
    global n
    n+=1
    data=e.get_text().encode()
    Path('receipt-'+tag+'-'+str(n)+'.txt').write_bytes(data)
    counter.set_text('Committed '+str(n))
    event(commit=n,sha256=hashlib.sha256(data).hexdigest())
b.connect('clicked',commit)
area=Gtk.DrawingArea()
area.set_size_request(387,105)
area.add_events(Gdk.EventMask.BUTTON_PRESS_MASK|Gdk.EventMask.BUTTON_RELEASE_MASK)
area.get_accessible().set_name('Canvas')
add(area,True)
k=0
def draw(widget,ctx):
    ctx.set_source_rgb(.04,.13,.23)
    ctx.paint()
    ctx.set_source_rgb(.17,.76,.43) if k else ctx.set_source_rgb(.97,.59,.18)
    ctx.rectangle(218,17,166,70)
    ctx.fill()
    ctx.set_source_rgb(1,1,1)
    ctx.set_font_size(24)
    ctx.move_to(19,60)
    ctx.show_text('Gate '+str(351+83*k))
    ctx.set_source_rgb(.04,.1,.16)
    ctx.move_to(258,60)
    ctx.show_text('Next')
def mouse(_,ev):
    global k
    if ev.type in (Gdk.EventType.BUTTON_PRESS,Gdk.EventType.BUTTON_RELEASE):
        down=ev.type==Gdk.EventType.BUTTON_PRESS
        ok=218<=ev.x<384 and 17<=ev.y<87 and ev.button==1
        if not down and ok:k+=1;area.queue_draw()
        event(pointer='press' if down else 'release',hit=ok,round=k)
area.connect('draw',draw)
area.connect('button-press-event',mouse)
area.connect('button-release-event',mouse)
w.connect('notify::is-active',lambda w,*args:event(active=w.is_active()))
w.show_all()
event(launch=tag)
Gtk.main()
event(done=True)
