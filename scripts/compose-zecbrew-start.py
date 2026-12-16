"""Render an anchored generated coffee plate as the Telegram /start animation.

  python scripts/compose-zecbrew-start.py --image <generated.png> \
    --layout wide --palette daily --steam-at 448,90 --gif <optional-preview.gif>

A wide plate uses the whole frame. A panel plate uses the right-hand matte.
Both are sized with contain and never move. Optional steam anchors use output
pixels just above the rim, measured in the 640x360 frame. To approve placement,
set --still <preview.png> for a one-frame output before making the full movie.
The still art is a separate input: this script uses it as provided, without
editing, inpainting, re-lighting or cropping the coffee itself.
"""
import argparse
import base64
import mimetypes
from pathlib import Path
import subprocess
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--image', required=True, type=Path, help='Generated JPG/PNG/WebP coffee plate')
parser.add_argument('--layout', default='wide', choices=('wide', 'panel'))
parser.add_argument('--palette', default='forest', choices=('forest','amber','daily','porcelain'))
parser.add_argument('--steam-at', metavar='X,Y', help='Steam origin in final 640x360 frame')
parser.add_argument('--still', type=Path, help='Export only a preview still')
parser.add_argument('--output', type=Path)
parser.add_argument('--gif', type=Path)
args = parser.parse_args()
if args.output is None:
    args.output = ROOT/'web/assets'/({'porcelain':'zecbrew-start-v12.mp4','daily':'zecbrew-start-v11.mp4','amber':'zecbrew-start-amber.mp4','forest':'zecbrew-start-coffee-v2.mp4'}[args.palette])
if args.palette!='forest' and args.layout!='wide':
    parser.error('Studio grading supports the original wide plate.')

anchor = None
if args.steam_at:
    try:
        anchor = tuple(map(int, args.steam_at.split(',')))
        assert len(anchor) == 2 and 305 <= anchor[0] <= 597 and 68 <= anchor[1] <= 270
    except (ValueError, AssertionError):
        parser.error('Use X,Y in the right safe area (x: 305-597; y: 68-270)')
mime = mimetypes.guess_type(args.image.name)[0]
if mime not in {'image/png', 'image/jpeg', 'image/webp'}:
    parser.error('An input PNG, JPEG or WebP is required')

still_data = f'data:{mime};base64,' + base64.b64encode(args.image.read_bytes()).decode()
logo = (ROOT/'web/assets/brand.svg').read_text(encoding='utf-8').replace(
    'transform="translate(115)" fill="#161514"', 'transform="translate(115)" fill="#'+ ('191B20' if args.palette=='porcelain' else '172137' if args.palette=='daily' else '0E1E42' if args.palette=='amber' else 'FFF8E5') + '"')
steam_svg = '''<svg id="vapor" width="104" height="107" viewBox="0 0 104 107" aria-hidden="true">
<defs>
  <linearGradient id="w" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="15" y2="100">
    <stop offset="0" stop-color="#fff6e6" stop-opacity="0"/>
    <stop offset=".42" stop-color="#fff6e6" stop-opacity=".85"/>
    <stop offset=".82" stop-color="#fff6e6" stop-opacity=".43"/>
    <stop offset="1" stop-color="#fff6e6" stop-opacity="0"/>
  </linearGradient>
  <filter id="blur" filterUnits="userSpaceOnUse" x="0" y="0" width="104" height="107">
    <feGaussianBlur stdDeviation="2.5"/>
  </filter>
</defs>
<g filter="url(#blur)" fill="none" stroke="url(#w)" stroke-linecap="round">
  <path d="M49 99C61 80 33 74 46 60C54 50 69 48 54 27Q43 11 54 9" stroke-width="9"/>
  <path d="M54 99C46 83 75 77 60 61C46 47 67 36 64 17" stroke-width="5.4"/>
  <path d="M47 102C53 91 26 76 40 67C55 56 42 41 37 35" stroke-width="4"/>
</g></svg>'''
style = '''
html,body {margin:0;width:640px;height:360px;overflow:hidden;background:#172a24;color:#fff8e5}
body {font-family:"Segoe UI",Arial,sans-serif}
.plate {position:absolute;inset:0;width:640px;height:360px;object-fit:contain;object-position:right center;display:block}
body.panel .plate {inset:24px 25px 24px auto;width:316px;height:312px;object-position:center}
.tint {position:absolute;inset:0;pointer-events:none;
  background:linear-gradient(90deg,#172a24fa,#172a24f0 20%,#172a24db 32%,#172a247a 44%,#172a2400 55%)}
body.panel .tint {background:linear-gradient(90deg,#172a24 46%,#172a2400 52%)}
.copy {position:absolute;left:43px;top:46px;right:310px;bottom:40px}
.brand svg {display:block;width:137px;height:auto}
h1 {font-size:42px;font-weight:660;letter-spacing:-2.3px;line-height:1.09;margin:51px 0 12px;white-space:nowrap}
h1 span {color:#d7e0b8}
p {margin:0;color:#f5eedc;font-size:16px;line-height:1.28}
.badge {position:absolute;bottom:0;display:flex;gap:8px;align-items:center;
  line-height:1;font-size:10.5px;letter-spacing:1.5px;font-weight:650;color:#dce7cc}
#led {display:block;width:6px;height:6px;border-radius:50%;background:#a8cd97;filter:drop-shadow(0 0 2px #a8cd97)}
#vapor {position:absolute;display:block;transform-origin:50% 100%;pointer-events:none}
'''
style += '''
body.amber {background:#FFDD9E;color:#0E1E42}
body.amber canvas, body.daily canvas, body.porcelain canvas {position:absolute;inset:0;width:640px;height:360px}
body.amber .tint {background:linear-gradient(90deg,#ffe2ac22,#ffe2ac00 39%);}
body.amber h1 span {color:#123887}
body.amber p {color:#273552}
body.amber .badge {color:#272C43}
body.amber #led {background:#174baa;filter:drop-shadow(0 0 2px #174baa)}
body.daily {background:#FFF8EE;color:#172137}
body.daily .tint {background:none}
body.daily .copy {left:43px;top:41px;right:326px;bottom:43px}
body.daily .brand svg {width:139px}
body.daily h1 {font-size:48px;font-weight:740;letter-spacing:-2.55px;line-height:1.01;margin:39px 0 17px}
body.daily h1 span {display:block;color:#233FC2}
body.daily p {font-size:17px;color:#172137;line-height:1.18}
body.daily .brand > svg {overflow:visible}
body.porcelain {background:#f5f5f7;color:#191b20}
body.porcelain .tint {background:none}
body.porcelain .copy {left:43px;top:41px;right:326px;bottom:40px}
body.porcelain .brand svg {width:140px}
body.porcelain h1 {font-size:51px;font-weight:720;letter-spacing:-3px;line-height:1.04;margin:36px 0 15px}
body.porcelain h1 span {display:block;color:#191b20}
body.porcelain p {width:fit-content;padding:6px 12px;border:1px solid #d6d7da;border-radius:20px;
  background:#ffffffa8;color:#32343a;font-size:15px;letter-spacing:-.08px}
body.porcelain .zed {color:#925708;font-weight:700;margin-right:3px}

'''
html = '''<!doctype html><html lang="ru"><head><meta charset="utf-8">
<style>'''+style+'''</style></head><body class="'''+args.layout+' '+args.palette+'''">
<img class="plate" alt="" src="'''+still_data+'''">'''+('<canvas id="amber-grade" width="640" height="360" aria-hidden="true"></canvas>' if args.palette!='forest' else '')+'''<div class="tint"></div>'''+(steam_svg if anchor else '')+'''
<div class="copy"><div class="brand">'''+logo+'''</div>
'''+('''<h1>Время <span>для кофе</span></h1>
<p>Кофейня в Telegram</p>''' if args.palette=='daily' else '''<h1>Кофе <span>и Zcash</span></h1>
<p><b class="zed">ZEC</b> · в Telegram</p>''' if args.palette=='porcelain' else '''<h1>Кофе <span>и счёт</span></h1>
<p>Кофейня в Telegram</p>
<div class="badge"><i id="led"></i>БЕЗ СПИСАНИЙ</div>''')+'''
</div></body></html>'''
place = r"""([frame, n, anchor, palette])=>{
    const t = frame/n;
    const pulse=(1+Math.cos(t*Math.PI*2))/2;
    const led=document.getElementById('led');
    if(led) led.style.opacity=(.58+.42*pulse).toString();
    const vapor=document.getElementById('vapor');
    if (!vapor) return;
    vapor.style.left=(anchor[0]-52)+'px';
    vapor.style.top=(anchor[1]-102)+'px';
    vapor.setAttribute('aria-hidden','true');
    const density=(palette==='daily'||palette==='porcelain')?[.53,.37,.28]:[.31,.24,.21];
    for (const [i,path] of Array.from(vapor.querySelectorAll('path')).entries()) {
        const phase=(t+.39+i/3)%1;
        const p=Math.sin(phase*Math.PI);
        path.style.opacity=(Math.pow(p,2.15)*density[i]).toString();
        path.setAttribute('transform','translate('+((phase-.5)*(i%2?6:-8))+' '+((1-phase)*18-11)+')');
    }
}"""
grade="""(palette) => {
 const im=document.querySelector('img.plate');
 const cvs=document.querySelector('#amber-grade');
 const ctx=cvs.getContext('2d',{willReadFrequently:true});
 const fit=Math.min(640/im.naturalWidth,360/im.naturalHeight);
 const w=im.naturalWidth*fit,h=im.naturalHeight*fit;
 ctx.fillStyle='#ffe2ac';ctx.fillRect(0,0,640,360);
 ctx.drawImage(im,640-w,(360-h)*.5,w,h);
 const px=ctx.getImageData(0,0,640,360);
 const smooth=(a,b,t)=>{const q=Math.max(0,Math.min(1,(t-a)/(b-a)));return q*q*(3-2*q);};
 const mix=(a,b,t)=>a+(b-a)*t;
 for(let y=0;y<360;y++)for(let x=0;x<640;x++) {
   const i=4*(y*640+x);
   const r=px.data[i],g=px.data[i+1],b=px.data[i+2];
   // The original green set is chromatically distinct from the brown coffee.
   // A soft edge matte preserves the pottery, crema, handle and their antialiasing.
   const clearArea=Math.max(1-smooth(226,252,x),1-smooth(47,53,y),smooth(623,631,x),smooth(335,346,y));
   const k=Math.max(clearArea,1-smooth(2,11,r-g));
   if(k<=0) continue;
   const u=x/639,v=y/359;
   const amber=smooth(0.08,1.02,v);
   const blue=smooth(.44,.91,u)*(1-.14*smooth(.24,.78,v));
   const spill=Math.max(-.1, Math.min(.6,(g-24)/100));
   const shadows=smooth(.44,.64,u)*smooth(.65,.97,v)*smooth(24,7,g);
   const warm=[mix(255,255,amber),mix(237,189,amber),mix(203,76,amber)];
   const sapphire=[
     mix(14,62,spill),
     mix(31,91,spill),
     mix(73,180,spill)
   ];
   const blend=Math.min(1,blue+.42*shadows);
   if(palette==='porcelain') {
     // Cool studio sweep and physical contact shade. Leave coffee color untouched.
     const right=smooth(.28,.99,u);
     const floor=smooth(.57,.98,v);
     const lamp=.55*Math.exp(-Math.pow((x-401)/205,2)-Math.pow((y-86)/125,2));
     const contact=.44*Math.exp(-Math.pow((x-449)/146,2)-Math.pow((y-312)/31,2))*smooth(244,297,y);
     for(const [j,lift] of [[0,0],[1,1],[2,4]]) {
       const paper=254+lift*.25-47*right+13*floor+21*lamp;
       px.data[i+j]=mix(px.data[i+j],mix(paper,81+lift,contact),k);
     }
     continue;
   }
   if(palette==='daily') {
     // Preserve the coffee, change only the set behind it. The editorial sweep
     // is ivory on the left and apricot on the right, with a cool floor bounce.
     const cut=smooth(.385,.585,u+(.5-v)*-.11);
     const sky=.62*smooth(.52,1,v)*(1-.9*smooth(.15,.52,u));
     const light=smooth(.18,.88,spill+.18);
     const shade=.27*Math.exp(-Math.pow((x-444)/169,2)-Math.pow((y-311)/32,2))*smooth(245,287,y);
     const orange=[255,mix(194,157,smooth(.33,1,v)),mix(141,83,smooth(.28,1,v))];
     for(let j=0;j<3;j++) {
       const paper=mix([255,248,238][j],[233,241,255][j],sky);
       const set=mix(orange[j],[255,226,195][j],light*.48);
       const tint=mix(mix(paper,set,cut),[130,55,30][j],shade);
       px.data[i+j]=mix(px.data[i+j],tint,k);
     }
     continue;
   }
   for(let j=0;j<3;j++) {
     const contact=.28*Math.exp(-Math.pow((x-441)/171,2)-Math.pow((y-311)/28,2))*smooth(245,285,y);
     const tint=mix(mix(warm[j],sapphire[j],blend),[10,20,45][j],contact);
     px.data[i+j]=mix(px.data[i+j],tint,k);
   }
 }
 ctx.putImageData(px,0,0);
}"""
n_frames = 72
with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page(viewport={'width':640,'height':360},device_scale_factor=1)
    page.set_content(html)
    page.evaluate('Promise.all([document.fonts.ready,document.querySelector(".plate").decode()])')
    if args.palette!='forest':
        page.evaluate(grade,args.palette)
    bounds=page.locator('.plate').bounding_box()
    page.evaluate(place, [0,n_frames,anchor,args.palette])
    if args.still:
        page.screenshot(path=str(args.still),animations='disabled')
    else:
        with subprocess.Popen(['ffmpeg','-hide_banner','-loglevel','error','-y',
             '-framerate','24','-f','image2pipe','-vcodec','png','-i','pipe:0',
             '-an','-c:v','libx264','-profile:v','main','-level:v','3.1','-crf','17','-preset','slow',
             '-pix_fmt','yuv420p','-movflags','+faststart',str(args.output)],
            stdin=subprocess.PIPE) as encoder:
            for i in range(n_frames):
                page.evaluate(place,[i,n_frames,anchor,args.palette])
                assert page.locator('.plate').bounding_box() == bounds
                frame=page.screenshot(animations='disabled')
                encoder.stdin.write(frame)
            encoder.stdin.close()
            if encoder.wait():
                raise SystemExit('MP4 encode failed')
    browser.close()
if args.gif and not args.still:
    subprocess.run(['ffmpeg','-hide_banner','-loglevel','error','-y',
        '-i',str(args.output),'-filter_complex',
        'fps=16,scale=480:270:flags=lanczos,split[p][g];[p]palettegen=max_colors=224[palette];[g][palette]paletteuse=dither=sierra2_4a:diff_mode=rectangle',
        '-loop','0',str(args.gif)], check=True)
