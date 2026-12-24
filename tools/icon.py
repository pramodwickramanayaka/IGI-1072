import cairocffi as c, io
from PIL import Image
OBS=(0x0B/255,0x0D/255,0x0E/255); MINT=(0x3D/255,0xF5/255,0xB0/255); CORAL=(1,0x6B/255,0x5E/255)
def rr(x,X,Y,W,H,R):
    x.new_sub_path(); import math
    x.arc(X+W-R,Y+R,R,-math.pi/2,0); x.arc(X+W-R,Y+H-R,R,0,math.pi/2); x.arc(X+R,Y+H-R,R,math.pi/2,math.pi); x.arc(X+R,Y+R,R,math.pi,1.5*math.pi); x.close_path()
def draw(s,muted=False,tray=False):
    sf=c.ImageSurface(c.FORMAT_ARGB32,s,s); x=c.Context(sf); x.scale(s/100,s/100)
    if not tray:
        rr(x,2,2,96,96,22); x.set_source_rgb(*OBS); x.fill_preserve(); x.set_source_rgba(*MINT,.35); x.set_line_width(2); x.stroke()
    else:
        rr(x,0,0,100,100,20); x.set_source_rgb(*OBS); x.fill()
    hs=[26,46,64,46,26] if s>20 else [34,60,34]
    n=len(hs); bw=9 if n==5 else 16; gap=6 if n==5 else 10; tot=n*bw+(n-1)*gap; X=50-tot/2
    for i,h in enumerate(hs):
        mid=i==n//2
        x.set_source_rgba(*(CORAL if muted else MINT),1 if (mid or not muted) else .55)
        rr(x,X,50-h/2,bw,h,bw/2); x.fill(); X+=bw+gap
    if muted:
        x.set_source_rgb(*OBS); x.set_line_width(18); x.move_to(18,82); x.line_to(82,18); x.stroke()
        x.set_source_rgb(1,1,1); x.set_line_width(8); x.move_to(18,82); x.line_to(82,18); x.stroke()
    b=io.BytesIO(); sf.write_to_png(b); return Image.open(b).convert('RGBA')
import sys
d='/home/claude/igi/src-tauri/icons/'
ims=[draw(s) for s in (16,20,24,32,40,48,64,128,256)]
ims[-1].save(d+'icon.ico',sizes=[(i.width,i.width) for i in ims],append_images=ims[:-1])
ims[-1].save(d+'icon.png'); draw(32).save(d+'32x32.png'); draw(32,tray=True).save(d+'tray.png'); draw(32,muted=True,tray=True).save(d+'tray-muted.png'); draw(512).save('/home/claude/igi/ui/icon.png')
sh=Image.new('RGBA',(700,280),(90,90,90,255)); X=10
for i in (draw(256),draw(128),draw(48),draw(32,tray=True),draw(32,muted=True,tray=True),draw(16)): sh.alpha_composite(i,(X,10)); X+=i.width+12
sh.save('/home/claude/igi/tools/icons-check.png')
