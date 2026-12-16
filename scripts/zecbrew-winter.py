"""Original opaque/transparent materials. Run: blender -b --factory-startup --python scripts/zecbrew-winter.py
No input downloads. Renders the in-app WebP. On CPU, use -- --quick for a 540px pass.
"""
import bpy
from mathutils import Vector
from math import sin, cos, pi, sqrt
from pathlib import Path
from random import Random
import sys

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
ROOT = Path(__file__).resolve().parents[1]
rng = Random(28)
quick = '--quick' in sys.argv
tau = pi * 2

def linear(c):
    return c / 12.92 if c < .04045 else ((c + .055) / 1.055) ** 2.4

def rgb(h):
    return tuple(linear(int(h[i:i + 2], 16) / 255) for i in (0, 2, 4))

def mat(name, color, roughness=.35, metallic=0, transmission=0, coat=0, sheen=0, ior=1.45):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n = m.node_tree.nodes.get('Principled BSDF')
    n.inputs['Base Color'].default_value = (*rgb(color), 1)
    for key, value in (
        ('Roughness', roughness), ('Metallic', metallic), ('Transmission Weight', transmission),
        ('Coat Weight', coat), ('Sheen Weight', sheen), ('IOR', ior),
    ):
        n.inputs[key].default_value = value
    return m

def grain(m, scale, distance, detail=2):
    nt = m.node_tree
    n = nt.nodes.new('ShaderNodeTexNoise')
    n.inputs['Scale'].default_value = scale
    n.inputs['Detail'].default_value = detail
    b = nt.nodes.new('ShaderNodeBump')
    b.inputs['Distance'].default_value = distance
    b.inputs['Strength'].default_value = .32
    nt.links.new(n.outputs['Fac'], b.inputs['Height'])
    nt.links.new(b.outputs['Normal'], nt.nodes.get('Principled BSDF').inputs['Normal'])

porcelain = mat('Ivory molded paper · subtly fibrous', 'FFF2DB', .4, coat=.11)
grain(porcelain, 100, .023)
cranberry = mat('Cranberry silk glaze', '861336', .31, coat=.35)
silk = mat('Wine-red satin ribbon', '9F1354', .30, metallic=.21, sheen=.32, coat=.31)
ink = mat('Coffee ink', '2F0C12', .51)
cream = mat('Cream transfer ink','FFF3D8', .38)
amber = mat('Apricot transfer ink', 'FFB544', .36)
snow = mat('Compacted snow', 'FFF8F1', .68)
snow.node_tree.nodes.get('Principled BSDF').inputs['Subsurface Weight'].default_value=.1
grain(snow, 105, .054)
pedestal = mat('Cranberry ceramic snow bank', '8C2440', .36, metallic=.14, coat=.24)
transparent = mat('Hand-polished crystal', 'FFF2EF', .125, transmission=.99, coat=.21, ior=1.22)
gold = mat('Beveled copper mint', 'E99536', .31, metallic=.85, coat=.25)
highlight = mat('Edge polish', 'FFD280', .24, metallic=.84)
mint_face = mat('Engraved mint gilt', 'FFF0BA', .29, metallic=.55)
coffee = mat('Espresso candy roast', '613424', .46, coat=.06)
tinsel = mat('Ruby ornament', 'CA1E4C', .28, metallic=.47, coat=.5)
fir = mat('Matte winter cranberry', '6E2139', .57, metallic=.12)
frost = mat('Frosted crystal', 'FFF3EA', .32, transmission=.77, ior=1.38)

def obj(name, verts, faces, material, smooth=True):
    m = bpy.data.meshes.new(name)
    m.from_pydata(verts, [], faces)
    m.validate()
    m.update()
    o = bpy.data.objects.new(name, m)
    scene.collection.objects.link(o)
    o.data.materials.append(material)
    for p in m.polygons:
        p.use_smooth = smooth
    return o

def bevel(o, amount, count=5):
    mod=o.modifiers.new('Rounded, sewn or cut edges','BEVEL')
    mod.width=amount
    mod.segments=count
    return o

def lathe(name, profile, material, location=(0,0,0), n=100, ellipse=(1,1), sculpt=None):
    verts, faces=[],[]
    for i, (r,z) in enumerate(profile):
        for j in range(n):
            a=tau*j/n
            radius, height = sculpt(r,z,a,i) if sculpt else (r,z)
            verts.append((radius*cos(a)*ellipse[0], radius*sin(a)*ellipse[1], height))
        if i:
            for j in range(n):
                k=(j+1)%n
                faces.append(((i-1)*n+j,(i-1)*n+k,i*n+k,i*n+j))
    o=obj(name,verts,faces,material)
    o.location=location
    return o

def torus(name, where, r, t, m, rot=(0,0,0)):
    bpy.ops.mesh.primitive_torus_add(major_segments=72,minor_segments=12, location=where,
      major_radius=r,minor_radius=t,rotation=rot)
    o=bpy.context.object
    o.name=name
    o.data.materials.append(m)
    for p in o.data.polygons:p.use_smooth=True
    return o

def box(name, location, dims, m, amount=.06):
    bpy.ops.mesh.primitive_cube_add(size=1,location=location)
    o=bpy.context.object
    o.name=name
    o.dimensions=dims
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    bevel(o,amount)
    o.modifiers.new('Machined surface normals','WEIGHTED_NORMAL')
    o.data.materials.append(m)
    return o

def sphere(name,where,size,m,rot=(0,0,0),segments=20):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segments, ring_count=12,location=where,rotation=rot)
    o=bpy.context.object
    o.name=name
    o.scale=size
    o.data.materials.append(m)
    for p in o.data.polygons:p.use_smooth=True
    return o

def line(name, points, width, m, auto=False):
    cu=bpy.data.curves.new(name,'CURVE')
    cu.dimensions='3D'
    cu.bevel_resolution=4
    cu.bevel_depth=width
    cu.resolution_u=18
    s=cu.splines.new('BEZIER')
    s.bezier_points.add(len(points)-1)
    for p,co in zip(s.bezier_points,points):
        p.co=co
        p.handle_left_type=p.handle_right_type='AUTO' if auto else 'VECTOR'
    cu.materials.append(m)
    o=bpy.data.objects.new(name,cu)
    scene.collection.objects.link(o)
    return o

# Glazed ceramic plinth with an irregular spun snow cap. The warm key makes
# the indentations and soft edge shadows legible against the red UI.
lathe('Ceramic base', [(0,-.27),(2.18,-.27),(2.34,-.22),(2.46,-.11),(2.54,-.03),
 (2.55,-.005),(2.52,.031),(2.37,.055),(0,.057)], pedestal, ellipse=(1,.68))
def drift(r,z,a,i):
    if r < .001: return r, z
    k=min(1,r*.95)
    waves=.028*sin(6*a-.2)+.014*cos(11*a+1.1)+.01*sin(17*a)
    return r+(.027*sin(4*a)+.019*cos(13*a))*k, z+waves*k*(.38 if i<2 else .69)
lathe('Snowbank', [(0,-.08),(2.45,-.076),(2.547,-.039),(2.575,.017),(2.577,.069),
 (2.53,.12),(2.39,.157),(2.25,.165),(1.96,.143),(1.4,.137),(.86,.144),(.41,.13),(0,.13)],
 snow, ellipse=(1,.68), sculpt=drift)

# The café's take-away cup. Real rolled paper rim, fluted insulating band,
# satin ceramic-like plastic lid, and original two-tone logo as geometry.
cx,cy=-.65,-.43
cup=(cx,cy,.14)
lathe('Molded ivory paper cup', [(0,.039),(.52,.039),(.568,.004),(.632,.0),(.653,.052),(.657,.109),
 (.731,1.0),(.812,2.05),(.827,2.159),(.875,2.167),(.884,2.197),(.872,2.237),(.818,2.239),
 (.81,2.17),(.631,.076),(0,.077)],porcelain,cup)
def ripples(r,z,a,i):
    return r+(0 if not 1<=i<=4 else .0076*(.54+.46*cos(a*104))) , z
lathe('Fluted cranberry sleeve',[(.685,.633),(.718,.638),(.734,.679),(.811,1.602),(.817,1.662),
 (.806,1.691),(.777,1.701)],cranberry,cup,416,sculpt=ripples)
for r,z in [(.734,.682),(.816,1.654)]:
    torus('Fine gilt sleeve seam',(cx,cy,cup[2]+z),r,.0067,highlight)
lathe('Snap-on cup lid',[(.808,2.115),(.86,2.114),(.897,2.127),(.911,2.166),(.909,2.237),(.898,2.27),
 (.865,2.308),(.807,2.331),(.79,2.393),(.774,2.418),(.701,2.426),(.616,2.421),(.58,2.387),
 (.568,2.367),(0,2.367)],cranberry,cup)
torus('Snap-fit seam',(cx,cy,cup[2]+2.152),.906,.012,cranberry)
sphere('Recessed drinking opening',(cx+.224,cy-.549,cup[2]+2.424),(.167,.057,.015),ink,rot=(0,0,.34))
sphere('Pressure hole',(cx-.171,cy+.539,cup[2]+2.415),(.026,.026,.015),ink)

logo_heading=-1.13
normal=Vector((cos(logo_heading),sin(logo_heading),0))
tangent=Vector((-sin(logo_heading),cos(logo_heading),0))
def brand_point(x,y):
    z=(50-y)*.0089+1.158
    r=.738+(.814-.738)*(z-.682)/(1.654-.682)
    a=logo_heading+(x-50)*.0089/r
    return (cx+(r+.017)*cos(a),cy+(r+.017)*sin(a),z+cup[2])
def cubic(out,b,c,d,steps=9):
    a=out[-1]
    for j in range(1,steps+1):
        t=j/steps; q=1-t
        out.append(tuple(q**3*a[i]+3*q*q*t*b[i]+3*q*t*t*c[i]+t**3*d[i] for i in (0,1)))
def logo_half():
    out=[(19,72)]
    cubic(out,(6,56),(21,28),(42,18))
    cubic(out,(55,12),(69,13),(76,21))
    cubic(out,(69,29),(59,34),(48,34))
    out.extend([(31,34),(27,44),(53,44)])
    cubic(out,(38,53),(25,65),(19,72))
    return out[:-1]
from mathutils.geometry import tessellate_polygon
from mathutils import Vector
for i,m in enumerate([amber,cream]):
    poly2d = logo_half()
    if i: poly2d=[(100-x,100-y) for x,y in poly2d]
    pts=[Vector((x,y,0)) for x,y in poly2d]
    tris=tessellate_polygon([pts])
    # Subdivide the pale ink fill in projection so even its broad face
    # actually conforms to the sleeve instead of cutting through the paper.
    verts=[]; faces=[]
    for tri in tris:
        a,b,c=(Vector(poly2d[index]) for index in tri)
        n=7
        d={}
        for j in range(n+1):
            for k in range(n+1-j):
                q=a+(b-a)*j/n+(c-a)*k/n
                d[j,k]=len(verts); verts.append(brand_point(*q))
        for j in range(n):
            for k in range(n-j):
                faces.append((d[j,k],d[j+1,k],d[j,k+1]))
                if j+k<n-1: faces.append((d[j+1,k],d[j+1,k+1],d[j,k+1]))
    o=obj('ZecBrew original bean decal',verts,faces,m,smooth=False)

# Clear casket with genuinely separate polished walls. Recessed faceted mint
# held inside like a small designer object. A raised gold Z catches the key.
gx,gy=1.04,.25
w,d,h=1.61,1.45,1.39
for sign in (-1,1):
    box('Crystal side',(gx+sign*w*.5,gy,.196+h*.5),(.076,d,h),transparent,.035)
    box('Crystal window',(gx,gy+sign*d*.5,.196+h*.5),(w+.058,.081,h),transparent,.039)
box('Milled crystal bottom',(gx,gy,.213),(w+.084,d+.084,.103),transparent,.043)
box('Satin plinth inside glass',(gx,gy,.279),(w-.176,d-.176,.076),frost,.029)
box('Crystal lid',(gx,gy,.204+h),(w+.126,d+.126,.117),transparent,.047)

def local_mint(x,y,z):
    a=.52
    return (gx-.16+cos(a)*x-sin(a)*y,gy+sin(a)*x+cos(a)*y,.819+z)
mintrot=(pi/2,0,.52)
bpy.ops.mesh.primitive_cylinder_add(vertices=112,radius=.506,depth=.101,rotation=mintrot,location=local_mint(0,0,0))
token=bpy.context.object
token.name='Amber ZEC token · milled edges'
token.data.materials.append(gold)
bevel(token,.025,5)
token.modifiers.new('Mint normals','WEIGHTED_NORMAL')
for z in (-.041,.045):
    torus('Mint rim',local_mint(0,-z,0),.461,.018,highlight,mintrot)
for j in range(70):
    a=tau*j/70
    p=local_mint(.495*cos(a),-.040,.495*sin(a))
    sphere('Reeded mint',p,(.013,.013,.019),highlight,segments=6)
z_path = [(-.23,.232),(-.053,.232),(-.053,.318),(.055,.318),(.055,.232),(.23,.232),(.23,.136),
 (-.078,-.129),(.23,-.129),(.23,-.232),(.055,-.232),(.055,-.312),(-.053,-.312),(-.053,-.232),
 (-.23,-.232),(-.23,-.137),(.071,.128),(-.23,.128)]
vz=[local_mint(x,y,z) for y in [-.048,-.085] for x,z in z_path]
num=len(z_path)
f=[tuple(range(num)),tuple(range(num,2*num))[::-1]]
f.extend((i,(i+1)%num,num+(i+1)%num,num+i) for i in range(num))
bevel(obj('Minted Z in relief',vz,f,mint_face,smooth=False),.009,4)

# One band at the right edge and one crossing the top only. The front glass
# is deliberately not obscured by an oversized bow or a cross stripe.
def ribbon(name, subdiv, cross, path, width, m=silk):
    v, q = [], []
    for i in range(subdiv+1):
        t=i/subdiv
        p,ac,up=path(t)
        ac,up=Vector(ac).normalized(),Vector(up).normalized()
        for j in range(cross+1):
            s=2*j/cross-1
            pos=Vector(p)+ac*(s*width(t))+up*(.013*(1-s*s)+.004*cos(s*8.2)*sin(pi*t))
            v.append(pos[:])
            if i and j:
                k=i*(cross+1)+j
                q.append((k-cross-2,k-cross-1,k,k-1))
    o=obj(name,v,q,m)
    thick=o.modifiers.new('Fabric thickness','SOLIDIFY')
    thick.thickness=.018
    bevel(o,.008,3)
    return o

def band(t):
    a=t*tau
    sq=lambda x: (1 if x>=0 else -1)*abs(x)**.22
    ny,nz=cos(a),sin(a)
    return ((gx+.49,gy+.777*sq(ny),.891+.801*sq(nz)),(1,0,0),(0,ny,nz))
ribbon('Sealed ribbon around glass',180,7,band,lambda t:.112)

def spline(path):
    curve=[]
    for k in range(len(path)-1):
        A=Vector(path[max(0,k-1)])
        B=Vector(path[k])
        C=Vector(path[k+1])
        D=Vector(path[min(len(path)-1,k+2)])
        curve.append((A,B,C,D))
    def sample(t):
        u=t*len(curve)
        i=min(len(curve)-1,int(u))
        a,b,c,d=curve[i];f=u-i
        return .5*(2*b+(c-a)*f+(2*a-5*b+4*c-d)*f*f+(-a+3*b-3*c+d)*f*f*f)
    return sample
for sign in [-1,1]:
    path=spline([(gx+.45,gy+.006,1.751),(gx+.45+sign*.27,gy+sign*.12,2.06),
       (gx+.45+sign*.61,gy+sign*.23,2.142),(gx+.45+sign*.68,gy+.035+sign*.23,1.954),
       (gx+.45+sign*.38,gy+sign*.084,1.801),(gx+.45,gy+.014,1.752)])
    def shape(t):
        p=path(t)
        axis=(path(min(1,t+.001))-path(max(0,t-.001))).normalized()
        horizontal=Vector((0,1,.22+sign*.43*sin(pi*t))).normalized()
        ac=(horizontal-axis*horizontal.dot(axis)).normalized()
        return (p,ac,axis.cross(ac).normalized())
    ribbon('Hand-folded satin loop',76,13,shape,lambda t:.08+.088*sin(pi*t))
sphere('Ribbon knot',(gx+.45,gy,1.772),(.167,.127,.096),silk,rot=(.3,.21,.4))
path=spline([(gx+.41,gy+.03,1.762),(gx+.57,gy-.17,1.721),(gx+.48,gy-.42,1.698),
 (gx+.55,gy-.735,1.641),(gx+.567,gy-.841,1.572)])
ribbon('Folded ribbon tail',57,9,lambda t:(path(t),(1,.13,-.12),(0,-.65,.7)),lambda t:.064+.067*t)

# A little ceramic fir and grouped glass ornaments; controlled negative space.
tx,ty=-1.96,.33
lathe('Ceramic tree trunk',[(0,0),(.095,0),(.124,.1),(.122,.38),(.096,.49),(0,.5)],porcelain,(tx,ty,.125))
for iz,(r,z,h) in enumerate([(.46,.34,.62),(.366,.62,.68),(.258,.884,.69)]):
    def scallop(radius,Z,a,i):
        return radius*(.965+.035*cos(11*a+iz*.42)), Z+.021*sin(11*a)*radius/max(.01,r)
    lathe('Fluted ceramic fir',[(0,0),(.62*r,0),(.96*r,.045),(r,.12),(.92*r,.22),(.55*r,h*.68),
     (.25*r,h*.91),(.068*r,h),(0,h+.014)],fir,(tx,ty,z),116,sculpt=scallop)
    edge=torus('White frost edge',(tx,ty,z+.122),r*.98,.013,snow)
for x,y,z,r,m in [(-1.62,-.94,.28,.115,highlight),(1.57,-.97,.344,.21,tinsel),(1.93,-.58,.278,.135,frost),
   (.42,-1.12,.237,.094,highlight),(-1.93,-.38,.234,.106,tinsel),(1.93,.62,.277,.138,frost)]:
    sphere('Handblown accent',(x,y,z),(r,r,r),m)
# Sparse organics: a few coffee beans with a crease in front of the sleeve.
for x,y,angle in [(-.49,-1.345,.5),(-.19,-1.39,1.1),(-.69,-1.301,1.5),(.066,-1.272,2.1)]:
    base=.17
    sphere('Roasted bean',(x,y,base+.033),(.105,.061,.049),coffee,rot=(0,0,angle))
    p=[]
    for i in range(9):
        d=(i/8-.5)*.167
        w=.015*sin(i/8*tau)
        p.append((x+d*cos(angle)-w*sin(angle),y+d*sin(angle)+w*cos(angle),base+.079-.61*d*d))
    line('Bean crease',p,.007,ink,True)
for j in range(84):
    a=rng.uniform(0,tau); r=rng.uniform(.8,2.43)
    x=r*cos(a); y=.64*r*sin(a)
    if (x-cx)**2+(y-cy)**2<.743**2 or abs(x-gx)<.84 and abs(y-gy)<.78: continue
    p=rng.uniform(.012,.044)
    sphere('Snow dust',(x,y,.151+rng.uniform(-.008,.021)),(p,p*.71,p*.56),snow,segments=8)

def aim(o, p):
    o.rotation_euler = (Vector(p)-o.location).to_track_quat('-Z','Y').to_euler()
def area(name,location,target,energy,size,color,shape='DISK',size_y=0):
    l=bpy.data.lights.new(name,'AREA');l.energy=energy;l.shape=shape;l.size=size
    if size_y: l.size_y=size_y
    l.color=color
    o=bpy.data.objects.new(name,l);scene.collection.objects.link(o);o.location=location;aim(o,target)
area('Warm 120 cm linen',(1.0,-4.5,7.15),(0,0,1),470,4.3,(1,.87,.82))
area('Lilac vertical strip',(5,1.3,4.2),(1,.14,1.12),730,2.1,(.91,.74,1),'RECTANGLE',5)
area('Iced window',(-4.6,-1.2,3.1),(-.3,0,1.7),560,2.49,(.79,.88,1),'RECTANGLE',4.1)
area('White edge behind cup',(-1.3,3.7,4.1),(.4,-.3,.7),725,2.6,(1,.92,.87),'RECTANGLE',3.6)

world=bpy.data.worlds.new('Winter softbox')
scene.world=world;world.use_nodes=True
world.node_tree.nodes.get('Background').inputs[0].default_value=(.27,.16,.19,1)
world.node_tree.nodes.get('Background').inputs[1].default_value=.32
bpy.ops.object.camera_add(location=(4.3,-8.7,5.32))
camera=bpy.context.object
aim(camera,(.05,-.08,1.1))
camera.data.type='ORTHO';camera.data.ortho_scale=5.65
scene.camera=camera
scene.render.engine='CYCLES'
scene.cycles.samples=20 if quick else 50
scene.cycles.use_denoising=True
scene.cycles.max_bounces=9
scene.cycles.transmission_bounces=7
if '--cpu' not in sys.argv:
    try:
        prefs=bpy.context.preferences.addons['cycles'].preferences
        prefs.compute_device_type='CUDA';prefs.get_devices()
        n=0
        for dev in prefs.devices:
            dev.use=dev.type=='CUDA'
            n+=dev.use
        if n: scene.cycles.device='GPU'
    except RuntimeError: pass
scene.view_settings.view_transform='AgX'
scene.view_settings.look='AgX - Medium High Contrast'
scene.render.film_transparent=True
scene.render.resolution_x=900
scene.render.resolution_y=710
scene.render.resolution_percentage=60 if quick else 100
scene.render.image_settings.file_format='WEBP'
scene.render.image_settings.color_mode='RGBA'
scene.render.image_settings.quality=92
scene.render.filepath=str(ROOT/'web'/'assets'/'zecbrew-winter.webp')
bpy.ops.render.render(write_still=True)
