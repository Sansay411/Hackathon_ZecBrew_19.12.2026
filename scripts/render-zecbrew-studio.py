"""ZecBrew studio packshot pipeline, offline: python scripts/render-zecbrew-studio.py.
Requires Blender 5, Playwright with Chrome, local npm Three.js, Pillow. No API calls.
Browser bakes the real recipe canvas maps, Blender renders the same triangle meshes.
Use --export-only to cache meshes and --reuse to iterate lighting; --publish
installs the validated WebPs, not the intermediate geometry or source PNGs.
"""
import base64, json, os, pathlib, shutil, subprocess, sys, tempfile
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
OUT = Path(tempfile.gettempdir()) / 'ZecBrew-3D-studio'
MODELS = 'zec_coin cappuccino latte espresso americano flatwhite matcha cocoa raf croissant cheesecake shield vault'.split()
EXPORT = r"""async name => {
  const T = await import('three');
  const cups = await import('/drinks.js');
  const pastries = await import('/pastries.js');
  const metals = await import('/treasures.js');
  const factories = Object.assign({},cups,pastries,metals);
  const title = name[0].toUpperCase()+name.slice(1);
  const factory = factories['create'+({zec_coin:'Coin',flatwhite:'FlatWhite'}[name]||title)];
  const root = factory({small:false,filled:true});
  if(root.userData.steam)root.remove(root.userData.steam);
  root.rotation.y += ({zec_coin:-.43,shield:.34,vault:-.43,americano:-.24,cocoa:-.21,espresso:-.13,flatwhite:-.12,cappuccino:-.15,cheesecake:-.14,croissant:.08})[name] || 0;
  root.updateMatrixWorld(true);
  const mapCache = {}, result=[];
  const pack=a=>{
    const bytes=new Uint8Array(a.buffer,a.byteOffset,a.byteLength);let bin='';
    for(let i=0;i<bytes.length;i+=16384)bin+=String.fromCharCode(...bytes.subarray(i,i+16384));
    return btoa(bin);
  };
  root.traverseVisible(o=>{
    if(!o.isMesh || o.name==='window-glint')return;
    const g=o.geometry, a=g.attributes, m=o.material;
    const n=a.position.count, nInst=o.isInstancedMesh?o.count:1;
    const verts=new Float32Array(3*n*nInst), normals=new Float32Array(verts.length);
    const cols=new Float32Array(4*n*nInst), uv=new Float32Array(2*n*nInst);
    const tris=new Uint32Array((g.index?.count||n)*nInst);
    for(let i=0;i<nInst;i++){
      const mat=new T.Matrix4(), tint=new T.Color(1,1,1), vec=new T.Vector3();
      if(o.isInstancedMesh){o.getMatrixAt(i,mat);if(o.instanceColor)o.getColorAt(i,tint);}
      mat.premultiply(o.matrixWorld);
      const nm=new T.Matrix3().getNormalMatrix(mat);
      for(let j=0;j<n;j++){
        const k=n*i+j;
        vec.fromBufferAttribute(a.position,j).applyMatrix4(mat);
        verts.set([vec.x,-vec.z,vec.y],3*k);
        vec.fromBufferAttribute(a.normal,j).applyNormalMatrix(nm);
        normals.set([vec.x,-vec.z,vec.y],3*k);
        const rgb=m.color.clone().multiply(tint);
        if(m.vertexColors && a.color)rgb.multiply(new T.Color().fromBufferAttribute(a.color,j));
        cols.set([rgb.r,rgb.g,rgb.b,1],4*k);
        if(a.uv)uv.set([a.uv.getX(j),a.uv.getY(j)],2*k)
      }
      const count=g.index?.count||n;
      for(let j=0;j<count;j++)tris[i*count+j]=(g.index?g.index.getX(j):j)+n*i;
    }
    const tex=m.map?.image?.toDataURL ? 'texture-'+m.map.id+'.png':null;
    if(tex && !(tex in mapCache))mapCache[tex]=m.map.image.toDataURL('image/png').split(',')[1];
    const role=o.name||((o.isInstancedMesh && o.parent.name==='foam')?'bubbles':m.metalness>.55?'metal':'detail');
    result.push({role,tex,verts:pack(verts),normals:pack(normals),tris:pack(tris),cols:pack(cols),uv:pack(uv),
      rough:m.roughness,metal:m.metalness,coat:m.clearcoat||0,opacity:m.opacity});
  });
  return {parts:result,textures:mapCache}
}"""

def export(names):
    from playwright.sync_api import sync_playwright
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel='chrome',headless=True)
        page = browser.new_page()
        def intercept(route):
            from urllib.parse import urlparse
            path=urlparse(route.request.url).path
            if path=='/':
                return route.fulfill(content_type='text/html',body='<script type="importmap">{"imports":{"three":"/three.module.js"}}</script>')
            if path in ('/three.module.js','/three.core.js'): js=ROOT/'node_modules/three/build'/path[1:]
            elif path in ('/drinks.js','/drink-maps.js','/pastries.js','/treasures.js'): js=ROOT/'web/3d/models'/path[1:]
            else: return route.abort()
            route.fulfill(path=js,content_type='text/javascript')
        page.route('**/*',intercept)
        page.goto('http://zecbrew.invalid/')
        for name in names:
            bundle=page.evaluate(EXPORT,name)
            maps=bundle.pop('textures')
            for tex,data in maps.items():
                (OUT/(name+'-'+tex)).write_bytes(base64.b64decode(data))
            (OUT/(name+'.json')).write_text(json.dumps(bundle,separators=(',',':')),encoding='utf-8')
            print(name, sum(len(base64.b64decode(x['tris']))//12 for x in bundle['parts']), 'faces',flush=True)
        browser.close()

def main():
    import argparse
    parser=argparse.ArgumentParser()
    parser.add_argument('--reuse',action='store_true')
    parser.add_argument('--export-only',action='store_true')
    parser.add_argument('--publish',action='store_true')
    parser.add_argument('--samples',type=int,default=32)
    parser.add_argument('--blender',default=os.getenv('BLENDER') or shutil.which('blender') or r'C:\Program Files\Blender Foundation\Blender 5.1\blender.exe')
    parser.add_argument('models',nargs='*')
    args=parser.parse_args()
    names=args.models or MODELS
    assert all(n in MODELS for n in names)
    OUT.mkdir(exist_ok=True)
    if not args.reuse: export(names)
    if args.export_only: return
    subprocess.run([args.blender,'-b','--factory-startup','--python-exit-code','1','-P',str(Path(__file__).resolve()),'--',str(args.samples),*names],check=True)
    from PIL import Image
    for name in names:
        file=OUT/(name+'.webp')
        with Image.open(file) as im:
            assert im.mode=='RGBA' and im.size==(512,512)
            box=im.getchannel('A').point(lambda x:255 if x>118 else 0).getbbox()
            assert box and min(*box[:2],512-box[2],512-box[3])>=10, (name,box)
            edges=((0,0,1,512),(0,0,512,1),(511,0,512,512),(0,511,512,512))
            assert all(im.getchannel('A').crop(edge).getextrema()[1]==0 for edge in edges), name
            assert file.stat().st_size<160000
            print(name, box, file.stat().st_size,flush=True)
    if args.publish:
        for name in names:
            shutil.copyfile(OUT/(name+'.webp'),ROOT/'web/assets/3d'/(name+'.webp'))

if '--' not in sys.argv and __name__=='__main__':
    main()
    sys.exit(0)

# This part runs only in Blender's Python.
if __name__=='__main__' and '--' in sys.argv:
    import bpy
    import math
    import numpy as np
    from mathutils import Vector
    argv=sys.argv[sys.argv.index('--')+1:]
    scene=bpy.context.scene
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene=bpy.context.scene
    scene.render.engine='CYCLES'
    prefs=bpy.context.preferences.addons['cycles'].preferences
    for api in ('OPTIX','CUDA','METAL','HIP'):
        try:
            prefs.compute_device_type=api
            prefs.refresh_devices()
            if any(d.type==api for d in prefs.devices):
                for device in prefs.devices: device.use=device.type==api
                scene.cycles.device='GPU'
                break
        except (RuntimeError,TypeError): pass
    scene.cycles.samples=int(argv[0])
    scene.cycles.use_denoising=True
    if prefs.compute_device_type=='OPTIX': scene.cycles.denoiser='OPTIX'
    scene.cycles.use_adaptive_sampling=True
    scene.cycles.adaptive_threshold=.015
    scene.cycles.max_bounces=6
    scene.cycles.diffuse_bounces=3
    scene.cycles.glossy_bounces=3
    scene.cycles.transmission_bounces=6
    scene.cycles.sample_clamp_indirect=4
    scene.cycles.caustics_reflective=False
    scene.cycles.caustics_refractive=False
    scene.cycles.seed=325
    scene.render.resolution_percentage=100
    scene.render.resolution_x=scene.render.resolution_y=512
    scene.render.image_settings.file_format='WEBP'
    scene.render.image_settings.color_mode='RGBA'
    scene.render.image_settings.quality=93
    scene.render.film_transparent=True

    scene.view_settings.view_transform='AgX'
    scene.view_settings.look='AgX - Medium High Contrast'
    scene.view_settings.exposure=-.25
    world=bpy.data.worlds.new("Cool studio")
    scene.world=world
    world.use_nodes=True
    world.node_tree.nodes.get('Background').inputs[0].default_value=(.85,.89,1,1)
    world.node_tree.nodes.get('Background').inputs[1].default_value=.38
    def add(name,data):
        ob=bpy.data.objects.new(name,data)
        scene.collection.objects.link(ob)
        return ob
    lens=bpy.data.cameras.new("Product")
    camera=add("Product",lens)
    scene.camera=camera
    lens.type='ORTHO'
    def panel(label,loc,size,energy,tint):
        light=bpy.data.lights.new(label,'AREA')
        light.energy=energy
        light.shape='RECTANGLE'
        light.size,light.size_y=size
        light.color=tint
        light.use_shadow=True
        ob=add(label,light)
        ob.location=loc
        ob.rotation_euler=(Vector((0,0,.68))-Vector(loc)).to_track_quat('-Z','Y').to_euler()
        return light
    panel('Key',(-3.2,-4.3,5.6),(3.4,4.2),500,(1,.91,.825))
    panel('Rim',(2,2.4,4.3),(2.9,1.8),440,(1,.947,.89))
    panel('Strip',(-3,1.1,2.1),(.48,3.8),95,(.64,.76,1))
    panel('Fill',(3,-3.6,2.4),(1.4,3.4),114,(.8,.89,1))
    bpy.ops.mesh.primitive_plane_add(size=36,location=(0,0,-.006))
    plane=bpy.context.active_object
    plane.is_shadow_catcher=True
    mat=bpy.data.materials.new('Paper')
    mat.diffuse_color=(.63,.65,.71,1)
    plane.data.materials.append(mat)
    def material(sku,p):
        role=p['role']
        mat=bpy.data.materials.new(role)
        mat.use_nodes=True
        nt=mat.node_tree
        node=nt.nodes.new
        link=nt.links.new
        bs=nt.nodes.get("Principled BSDF")
        def param(k,v): bs.inputs[k].default_value=v
        param('Metallic',p['metal'])
        param('Roughness',p['rough'])
        param('Coat Weight',p['coat'])
        param('Coat Roughness',.18)
        col=node('ShaderNodeVertexColor')
        col.layer_name='Recipe'
        rgb=col.outputs[0]
        if p['tex']:
            pic=node('ShaderNodeTexImage')
            pic.image=bpy.data.images.load(str(OUT/(sku+'-'+p['tex'])),check_existing=True)
            pic.interpolation='Linear'
            mix=node('ShaderNodeMixRGB')
            mix.blend_type='MULTIPLY'
            mix.inputs[0].default_value=1
            link(rgb,mix.inputs[1]);link(pic.outputs[0],mix.inputs[2])
            rgb=mix.outputs[0]
        link(rgb,bs.inputs['Base Color'])
        if role=='glass' or (p['opacity']<1 and role=='metal'):
            param('Transmission Weight',1)
            param('Metallic',0)
            param('IOR',1.45)
            param('Roughness',.055)
            param('Coat Weight',.13)
            bs.inputs['Base Color'].links[0] and nt.links.remove(bs.inputs['Base Color'].links[0])
            param('Base Color',(.97,.984,1.,1))
        if role=='bubbles':
            param('Transmission Weight',.65);param('IOR',1.29)
        if role=='liquid':
            link(rgb,bs.inputs['Emission Color'])
            param('Emission Strength',.17)
        if role=='indicator':
            param('Emission Color',(.41,1,.6,1));param('Emission Strength',.7)
        if role=='zec':
            # Tint links select graphite oxide vs polished gold on the same indexed blank.
            tone=node('ShaderNodeRGBToBW');link(rgb,tone.inputs[0])
            ramp=node('ShaderNodeValToRGB')
            ramp.color_ramp.elements[0].color=(.42,.42,.42,1)
            ramp.color_ramp.elements[1].color=(.24,.24,.24,1)
            ramp.color_ramp.elements[1].position=.35
            link(tone.outputs[0],ramp.inputs['Fac']);link(ramp.outputs[0],bs.inputs['Roughness'])
            param('Coat Weight',.22)
        if role in ('glaze','saucer','porcelain','handle','stoneware'):
            param('Coat Weight',.48);param('Coat Roughness',.19)
        if role=='meniscus': param('Roughness',.39 if sku in ('espresso','americano') else .61)
        # Camera-scale variations, not screen-space filters.
        texture = {
            'butter-layers':(61,.012,.51),'biscuit':(45,.016,.64),'mascarpone':(81,.005,.35),
            'meniscus':(133,.003,.24),'glaze':(135,.002,.19),'sleeve':(167,.003,.3),
            'zec':(197,.0009,.34),'paper-cup':(121,.0012,.38),'chantilly':(99,.004,.23),
            'drizzle':(44,.0031,.28),'stoneware':(138,.0018,.17)
        }.get(role)
        if texture:
            tc=node("ShaderNodeTexCoord")
            noise=node("ShaderNodeTexNoise")
            noise.inputs['Scale'].default_value=texture[0]
            noise.inputs['Detail'].default_value=3
            noise.inputs['Roughness'].default_value=.66
            link(tc.outputs['Generated'],noise.inputs['Vector'])
            bump=node('ShaderNodeBump')
            bump.inputs['Distance'].default_value=texture[1]
            bump.inputs['Strength'].default_value=texture[2]
            link(noise.outputs[0],bump.inputs['Height'])
            link(bump.outputs[0],bs.inputs['Normal'])
        return mat

    # Keep the contact shadow on transparent media without a cut edge when a
    # product is used on graphite or near-white. Product bounds start at 27px.
    t=bpy.data.node_groups.new('Feather shadow at canvas edge','CompositorNodeTree')
    scene.compositing_node_group=t
    t.interface.new_socket(name="Image",in_out='OUTPUT',socket_type='NodeSocketColor')
    output=t.nodes.new('NodeGroupOutput')
    render=t.nodes.new('CompositorNodeRLayers')
    aperture=t.nodes.new('CompositorNodeEllipseMask')
    aperture.inputs['Size'].default_value=(.78,.818)
    feather=t.nodes.new('CompositorNodeBlur')
    feather.inputs['Size'].default_value=(41.,41.)
    cut=t.nodes.new('CompositorNodeSetAlpha')
    t.links.new(aperture.outputs[0],feather.inputs[0])
    def mathnode(op,one,two):
        n=t.nodes.new('ShaderNodeMath')
        n.operation=op
        n.use_clamp=True
        t.links.new(one,n.inputs[0])
        if isinstance(two,float):n.inputs[1].default_value=two
        else:t.links.new(two,n.inputs[1])
        return n.outputs[0]
    # The paper shadow remains translucent, even over tinted cards. Do not
    # lower coverage or soften the product itself.
    subject=mathnode('MULTIPLY',mathnode('SUBTRACT',render.outputs['Alpha'],.74),4.6)
    strength=mathnode('MULTIPLY',feather.outputs[0],.46)
    mask=mathnode('MAXIMUM',subject,strength)
    t.links.new(mask,cut.inputs['Alpha'])
    t.links.new(render.outputs['Image'],cut.inputs['Image'])
    t.links.new(cut.outputs['Image'],output.inputs['Image'])
    for sku in argv[1:]:
        scene.render.use_compositing=sku not in ('zec_coin','shield')
        data=json.loads((OUT/(sku+'.json')).read_text(encoding='utf-8'))
        meshes=[];points=[]
        for p in data['parts']:
            def decode(key,dim,dtype=np.float32):
                return np.frombuffer(base64.b64decode(p[key]),dtype=dtype).reshape((-1,dim))
            verts=decode('verts',3)
            faces=decode('tris',3,np.int32)
            mesh=bpy.data.meshes.new(p['role'])
            mesh.from_pydata(verts.tolist(),[],faces.tolist())
            mesh.update()
            ob=add(p['role'],mesh)
            if p['role']=='glass' or p['opacity']<1: ob.visible_shadow=False
            mesh.polygons.foreach_set('use_smooth',np.ones(len(mesh.polygons),dtype=bool))
            mesh.normals_split_custom_set_from_vertices(decode('normals',3).tolist())
            colors=mesh.color_attributes.new('Recipe','FLOAT_COLOR','POINT')
            colors.data.foreach_set('color',decode('cols',4).ravel())
            if p['tex']:
                uv=mesh.uv_layers.new(name='UVMap')
                uv.data.foreach_set('uv',decode('uv',2)[faces.ravel()].ravel())
            mesh.materials.append(material(sku,p))
            meshes.append(ob);points.append(verts)
        tilt={'zec_coin':.17,'shield':.14,'vault':.36,'croissant':.62,'cheesecake':.49,
              'cappuccino':.63,'espresso':.59,'flatwhite':.62,
              'latte':.36,'matcha':.40,'raf':.35,'cocoa':.43,'americano':.51}[sku]
        # Fit projected mesh bounds, leaving transparent margins. Same virtual
        # table in every shot. No discontinuous per-frame camera adjustments.
        cloud=np.concatenate(points,axis=0)
        plane.location.z=float(cloud[:,2].min())-.004
        plane.hide_render=sku in ('zec_coin','shield')
        if not plane.hide_render:
            # Keep the aperture centered on the foot for the short cups.
            aperture.inputs['Position'].default_value=(.5,.494)
        forward=np.array([0,-math.cos(tilt),math.sin(tilt)])
        up=np.array([0,math.sin(tilt),math.cos(tilt)])
        screen=np.column_stack((cloud[:,0],cloud@up))
        left=screen.min(axis=0);right=screen.max(axis=0)
        lens.ortho_scale=float(max(right-left)) / (.91 if sku in ('zec_coin','shield') else .865)
        mid=(left+right)/2
        camera.location=tuple((mid[0],0,0)+up*(mid[1]-.015*lens.ortho_scale)+forward*12)
        camera.rotation_euler=(math.pi/2-tilt,0,0)
        scene.render.filepath=str(OUT/(sku+'.webp'))
        bpy.ops.render.render(write_still=True)
        for obj in meshes:
            bpy.data.objects.remove(obj,do_unlink=True)
