"""Render the original ZecBrew Telegram /start loop (Blender 5.1 + FFmpeg).

blender -b -P scripts/render-zecbrew-start.py -- <output-path> [--preview]

Full render: 72 RGB frames piped into H.264 by FFmpeg. Preview: one PNG.
The host script may composite vector brand paths + Russian type on the left.
"""
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
if not argv:
    raise SystemExit('Expected an output file path after --')
output = Path(argv[0]).resolve()
preview = '--preview' in argv
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 32 if preview else 14
scene.cycles.use_denoising = True
scene.cycles.seed = 29
scene.cycles.max_bounces = 8
scene.cycles.transmission_bounces = 6
scene.cycles.glossy_bounces = 4
scene.cycles.caustics_reflective = False
scene.cycles.caustics_refractive = False
prefs = bpy.context.preferences.addons['cycles'].preferences
for backend in ('OPTIX', 'CUDA'):
    try:
        prefs.compute_device_type = backend
        prefs.refresh_devices()
        if any(device.type == backend for device in prefs.devices):
            for device in prefs.devices:
                device.use = device.type == backend
            scene.cycles.device = 'GPU'
            break
    except RuntimeError:
        pass
# Let concurrent project work retain desktop responsiveness on CPU-only systems.
scene.render.threads_mode = 'FIXED'
scene.render.threads = min(8, os.cpu_count() or 1)
scene.render.resolution_x = 640
scene.render.resolution_y = 360
scene.render.resolution_percentage = 100
scene.render.fps = 24
scene.render.image_settings.file_format = 'PNG'
scene.render.image_settings.color_mode = 'RGB'
scene.render.image_settings.compression = 7
scene.view_settings.view_transform = 'AgX'
scene.view_settings.look = 'AgX - Medium High Contrast'
scene.world = bpy.data.worlds.new('Burgundy studio')
scene.world.use_nodes = True
scene.world.node_tree.nodes['Background'].inputs[0].default_value = (.22, .103, .17, 1)
scene.world.node_tree.nodes['Background'].inputs[1].default_value = .34

def lin(s):
    s = int(s, 16) / 255
    return s / 12.92 if s < .04045 else ((s + .055) / 1.055) ** 2.4

def color(s):
    return tuple(lin(s[i:i+2]) for i in range(0, 6, 2)) + (1,)

def material(name, hexcolor, rough=.36, metal=0, coat=0, transmission=0, ior=1.45):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n = m.node_tree.nodes.get('Principled BSDF')
    for k,v in {'Base Color':color(hexcolor),'Roughness':rough,'Metallic':metal,'Coat Weight':coat,
                'Transmission Weight':transmission,'IOR':ior}.items():
        n.inputs[k].default_value=v
    return m

def associate(o, parent, name, m):
    o.name=name
    if m: o.data.materials.append(m)
    if parent: o.parent=parent
    return o

def bevel(o, width, seg=5, weighted=True):
    b=o.modifiers.new('Rounded edge','BEVEL')
    b.width=width
    b.segments=seg
    if weighted:
        w=o.modifiers.new('Weighted normals','WEIGHTED_NORMAL')
        w.keep_sharp=True

def cube(name, pos, size, m, rounding=0, parent=None):
    bpy.ops.mesh.primitive_cube_add(size=1, location=pos)
    o=bpy.context.object
    o.dimensions=size
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    if rounding:
        for f in o.data.polygons: f.use_smooth=True
        bevel(o,rounding)
    return associate(o,parent,name,m)

def cylinder(name, pos, radius, depth, m, parent=None, across_y=False, rounding=.025, radius_top=None):
    bpy.ops.mesh.primitive_cone_add(vertices=80,radius1=radius,radius2=radius if radius_top is None else radius_top,
        depth=depth,location=pos,rotation=(math.pi/2,0,0) if across_y else (0,0,0))
    o=bpy.context.object
    for f in o.data.polygons: f.use_smooth=True
    if rounding: bevel(o, rounding)
    return associate(o,parent,name,m)

def sphere(name, pos, size, m, parent=None):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24,ring_count=14,location=pos)
    o=bpy.context.object
    o.scale=size
    for f in o.data.polygons: f.use_smooth=True
    return associate(o,parent,name,m)

def empty(name,pos):
    o=bpy.data.objects.new(name,None)
    scene.collection.objects.link(o)
    o.location=pos
    return o

def box_shell(name, pos, dims, m, parent):
    # Two air/glass interfaces, not a solid block. Thin walls around the prize pocket.
    o=cube(name,pos,dims,m,.12,parent)
    s=o.modifiers.new('Molded glass thickness','SOLIDIFY')
    s.thickness=.034
    s.use_even_offset=True
    # The box is intentionally clear on its coin side.
    return o

def ribbon(name, pts, widths, m, parent, axis=(0,1,0), thickness=.019):
    """Cubic centerline with a crowned satin cross-section; width can vary along the curve."""
    v=[Vector(p) for p in pts]
    sec=Vector(axis).normalized()
    vertices=[]
    faces=[]
    steps=38
    strips=8
    for i in range(steps+1):
        t=i/steps; r=1-t
        center=r**3*v[0]+3*r*r*t*v[1]+3*r*t*t*v[2]+t**3*v[3]
        tangent=(3*r*r*(v[1]-v[0])+6*r*t*(v[2]-v[1])+3*t*t*(v[3]-v[2])).normalized()
        cross=(sec-tangent*tangent.dot(sec)).normalized()
        normal=tangent.cross(cross).normalized()
        for j in range(strips+1):
            u=j/strips*2-1
            vertices.append(center+cross*u*(widths[0]*r+widths[1]*t+math.sin(t*math.pi)*widths[2])/2
                +normal*(1-u*u)*.038*math.sin(math.pi*t))
    for i in range(steps):
        for j in range(strips):
            f=i*(strips+1)+j
            faces.append((f,f+1,f+strips+2,f+strips+1))
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata(vertices,[],faces)
    mesh.update()
    o=bpy.data.objects.new(name,mesh)
    scene.collection.objects.link(o)
    for p in mesh.polygons: p.use_smooth=True
    sol=o.modifiers.new('Actual cloth thickness','SOLIDIFY')
    sol.thickness=thickness
    bevel(o,.008,3,False)
    return associate(o,parent,name,m)

def band(name,x, half_width, y, z, radius, m, parent):
    # Rounded four corners following the gift profile, not a flat painted stripe.
    verts=[]
    faces=[]
    for cy,cz,phase in [(y,z,0),(-y,z,90),(-y,-z,180),(y,-z,270)]:
        for step in range(10):
            angle=math.radians(phase+90*step/9)
            p=(cy+radius*math.cos(angle),cz+radius*math.sin(angle))
            verts.extend(((x-half_width,*p),(x+half_width,*p)))
    n=len(verts)
    for i in range(0,n,2): faces.append((i,i+1,(i+3)%n,(i+2)%n))
    mesh=bpy.data.meshes.new(name)
    mesh.from_pydata(verts,[],faces);mesh.update()
    o=bpy.data.objects.new(name,mesh);scene.collection.objects.link(o)
    for p in mesh.polygons: p.use_smooth=True
    sol=o.modifiers.new('Satin thickness','SOLIDIFY');sol.thickness=.016
    bevel(o,.01,3,False)
    return associate(o,parent,name,m)

def torus(name,pos,major,minor,m,parent=None,across_y=False):
    bpy.ops.mesh.primitive_torus_add(major_segments=72,minor_segments=10,
       location=pos,major_radius=major,minor_radius=minor,rotation=(math.pi/2,0,0) if across_y else (0,0,0))
    o=bpy.context.object
    for p in o.data.polygons: p.use_smooth=True
    return associate(o,parent,name,m)

floor=material('Mulled cherry','76122D',.37)
ceramic=material('Milk porcelain','FFF0D7',.23,0,.23)
porcelain=material('Snow sugar','FFEADC',.47)
gold=material('Honey gold','F9AE55',.25,.75,.31)
etched=material('Etched dark caramel','8D4B21',.31,.52)
card=material('Mulberry paper wrap','722039',.46)
coffee=material('Espresso','4B2114',.18,0,.20)
glass=material('Clear pink glass','F9EDFF',.080,0,.15,1,1.46)
satin=material('Violet satin','7041BC',.30,.27,.26,0,1.49)
satin.node_tree.nodes['Principled BSDF'].inputs['Sheen Weight'].default_value=.19
satin.node_tree.nodes['Principled BSDF'].inputs['Sheen Tint'].default_value=color('C5AAFC')
cup_black=material('Espresso ink','211818',.39)
tree_green=material('Evergreen chocolate','315448',.31,.13,.16)

cube('Infinite mulled cherry studio',(0,0,-.22),(200,180,.4),floor)

# Deliberately keep props on the right. The left side is the typographic lane.
stage=empty('Snow porcelain stage',(1.52,.03,0))
cylinder('Wide porcelain snow plinth',(0,0,.09),1.32,.21,porcelain,stage,rounding=.087)
torus('Copper rim',(0,0,.071),1.29,.014,gold,stage)

gift=empty('Floating acetate gift',(1.55,.1,1.27))
box_shell('Rounded hollow prize box',(0,0,0),(1.70,1.38,1.41),glass,gift)
# Violet ribbons on both flanks leave a visible gold aperture across the front.
for x in (-.55,.55):
    band('Wrapped satin side',x,.105,.59,.61,.107,satin,gift)
cube('Gathered knot',(.02,-.015,.76),(.33,.35,.23),satin,.096,gift).rotation_euler.z=-.16
ribbon('Left grosgrain loop',[(0,.04,.81),(-.56,-.03,1.54),(-1.03,.11,.97),(-.18,.035,.765)],(.18,.19,.22),satin,gift)
ribbon('Right grosgrain loop',[(.07,.07,.81),(.62,.16,1.63),(1.01,.24,.99),(.24,.06,.78)],(.18,.15,.21),satin,gift)
ribbon('Trailing strip, left',[(-.07,-.045,.763),(-.33,-.20,.955),(-.65,-.55,.57),(-.83,-.25,.335)],(.18,.27,.08),satin,gift)
ribbon('Trailing strip, right',[(.13,-.03,.755),(.60,-.23,.88),(.53,-.64,.60),(.85,-.40,.50)],(.17,.24,.09),satin,gift)

coin=empty('Embossed coin',(0,0,0));coin.parent=gift;coin.location=(.065,-.28,-.05)
token_gold=material('Token honey face','FFC16A',.26,.51,.26)
cylinder('Milled golden token',(0,0,0),.465,.12,token_gold,coin,True,.022)
torus('Sunken mint rim',(0,-.061,0),.397,.010,etched,coin,True)
torus('Outer polished rim',(0,-.070,0),.425,.016,gold,coin,True)

font_path=Path(os.getenv('WINDIR','C:/Windows'))/'Fonts'/'bahnschrift.ttf'
font = bpy.data.fonts.load(str(font_path)) if font_path.exists() else None
def letter(name, text, pos, size, m, parent, tracking=1, depth=.006):
    curve=bpy.data.curves.new(name,'FONT')
    curve.body=text;curve.size=size;curve.align_x='CENTER';curve.align_y='CENTER'
    curve.space_character=tracking
    curve.extrude=depth;curve.bevel_depth=.003
    if font: curve.font=font
    o=bpy.data.objects.new(name,curve);scene.collection.objects.link(o);o.parent=parent
    o.location=pos;o.rotation_euler.x=math.pi/2;o.data.materials.append(m)
    return o
letter('Raised Z on the coin','Z',(0,-.077,.019),.56,etched,coin,depth=.012)
for z in (-.234,.231):
    cube('Mint tablet',(0,-.082,z),(.063,.021,.059),etched,.011,coin)
letter('Small token legend','Z E C',(0,-.078,-.322),.082,etched,coin,depth=.002)

cup=empty('Espresso to go',(2.66,-.63,.31))
cylinder('Ceramic tapered cup',(0,0,.306),.234,.609,ceramic,cup,rounding=.037,radius_top=.305)
cylinder('Roasted cherry paper sleeve',(0,0,.281),.25,.245,card,cup,rounding=.011,radius_top=.28)
torus('Glazed ceramic lip',(0,0,.607),.286,.027,ceramic,cup)
cylinder('Real espresso surface',(0,0,.600),.274,.025,coffee,cup,rounding=.004)
cylinder('Small cream patch',(0,-.266,.28),.090,.015,ceramic,cup,True,.004)
letter('Small printed Z','Z',(0,-.277,.279),.120,cup_black,cup,depth=.001)

# Subordinate snow accent and a stylized porcelain evergreen.
tree=empty('Winter porcelain tree',(2.71,.89,.22))
for z,r,h in [(.24,.32,.46),(.50,.26,.44),(.72,.188,.36)]:
    cylinder('Fir tier',(0,0,z),r,h,tree_green,tree,rounding=.064,radius_top=.021)
cylinder('Fir trunk',(0,0,.075),.10,.15,etched,tree,rounding=.020)
for x,y,z,r in [(-.90,-.27,.235,.07),(-.84,-.54,.245,.052),(.49,-.93,.247,.066),(.65,-.89,.24,.039),(.93,.11,.24,.083)]:
    sphere('Sugar snow pebble',(x,y,z),(r*1.20,r,r*.70),porcelain,stage)

cam_data=bpy.data.cameras.new('Hero lens')
cam=bpy.data.objects.new('Hero camera',cam_data);scene.collection.objects.link(cam);scene.camera=cam
cam.location=(.07,-10,6.0)
cam.rotation_euler=(Vector((.07,0,1.28))-cam.location).to_track_quat('-Z','Y').to_euler()
cam_data.type='ORTHO';cam_data.ortho_scale=6.84

def light(name, pos, target, energy, size, hue):
    data=bpy.data.lights.new(name,'AREA')
    data.energy=energy;data.shape='DISK';data.size=size;data.color=color(hue)[:3]
    o=bpy.data.objects.new(name,data);scene.collection.objects.link(o)
    o.location=pos;o.rotation_euler=(Vector(target)-o.location).to_track_quat('-Z','Y').to_euler()
    return o
light('Warm softbox',(-2,-3.8,6.3),(1.5,0,1),660,4.2,'FFE2C6')
light('Lavender strip',(4.9,1,4.6),(1.5,0,1.2),630,2.1,'DEC9FF')
light('Silk bounce',(1.45,-5.6,2.4),(1.5,0,1.2),155,3.50,'FCEAFF')
light('Cherry gradient on the floor',(2.5,3.5,5.2),(2,2,0),340,3.6,'FFC0CA')
light('Token bounce card',(1.28,-2.6,1.89),(1.56,0,1.3),94,1.65,'FFE7CA')
rim=light('Travelling white glint',(1,1.75,4),(1.48,0,1.3),105,1,'FFEAD6')

def place(i):
    t=i/72*math.tau
    gift.location.z=1.325+.085*math.sin(t-.24)
    gift.rotation_euler=(.035*math.sin(t+.18),-.105+.065*math.sin(t+.42),-.22+.27*math.sin(t))
    coin.rotation_euler=(.11*math.sin(t-.5),-.08,.24*math.sin(t-.65))
    rim.location.x=1.58+2.1*math.sin(t+.5)
    rim.rotation_euler=(Vector((1.5,0,1.3))-rim.location).to_track_quat('-Z','Y').to_euler()

if preview:
    frame=next((int(arg.split('=')[1]) for arg in argv if arg.startswith('--frame=')),0)
    place(frame)
    scene.render.filepath=str(output)
    bpy.ops.render.render(write_still=True)
else:
    # Use a single temporary PNG beside the movie; do not leave frame batches in the project.
    fd, frame_path=tempfile.mkstemp(suffix='.png')
    os.close(fd)
    cmd=['ffmpeg','-hide_banner','-loglevel','error','-y','-framerate','24','-f','image2pipe','-vcodec','png',
         '-i','pipe:0','-an','-c:v','libx264','-preset','fast','-crf','16','-pix_fmt','yuv420p','-movflags','+faststart',str(output)]
    try:
        p=subprocess.Popen(cmd,stdin=subprocess.PIPE)
        try:
            for i in range(72):
                scene.frame_set(i+1);place(i)
                scene.render.filepath=frame_path
                bpy.ops.render.render(write_still=True)
                p.stdin.write(Path(frame_path).read_bytes())
            p.stdin.close()
            if p.wait():
                raise RuntimeError('ffmpeg encode failed')
        finally:
            if p.poll() is None:
                p.terminate()
                p.wait()
    finally:
        Path(frame_path).unlink(missing_ok=True)
