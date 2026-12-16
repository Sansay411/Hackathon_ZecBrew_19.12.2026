"""Produce the short silent ZecBrew checkout film from the exact checkout coin mesh.

Windows: python scripts/render-zecbrew-payment.py
Requires Blender >=5, FFmpeg and the offline studio exporter dependencies.
--reuse skips mesh export. --preview renders stills 1, 13, 23 and 48 to TEMP.
Without --preview, installs the WebP poster and the H.264 MP4 finished files.
"""
import base64
import json
import math
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = Path(tempfile.gettempdir()) / 'ZecBrew-Payment-Studio'
MODEL = OUT.parent / 'ZecBrew-3D-studio' / 'zec_coin.json'
WIDTH, HEIGHT, FPS, FRAMES = 512, 280, 24, 48

def run():
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--reuse', action='store_true')
    parser.add_argument('--preview', action='store_true')
    parser.add_argument('--blender', default=os.getenv('BLENDER') or shutil.which('blender') or r'C:\Program Files\Blender Foundation\Blender 5.1\blender.exe')
    parser.add_argument('--ffmpeg', default=shutil.which('ffmpeg'))
    args = parser.parse_args()
    OUT.mkdir(exist_ok=True)
    if not args.reuse:
        subprocess.run([sys.executable, str(ROOT/'scripts/render-zecbrew-studio.py'), '--export-only', 'zec_coin'], check=True)
    checks = ('preview',) if args.preview else ()
    subprocess.run([args.blender, '-b', '--factory-startup', '--python-exit-code', '1',
                    '-P', str(Path(__file__).resolve()), '--', *checks], check=True)
    if args.preview:
        return
    if not args.ffmpeg:
        raise RuntimeError('FFmpeg is missing')
    ff = [args.ffmpeg, '-hide_banner', '-loglevel', 'error', '-y']
    poster, video = OUT/'zecpay.webp', OUT/'zecpay.mp4'
    subprocess.run(ff + ['-i', str(OUT/'0001.png'), '-frames:v','1', '-c:v','libwebp',
                         '-quality','89', str(poster)], check=True)
    for crf in (20, 23, 26):
        subprocess.run(ff + ['-framerate', str(FPS), '-i', str(OUT/'%04d.png'),
                             '-frames:v', str(FRAMES), '-an', '-c:v', 'libx264', '-preset', 'slow',
                             '-crf', str(crf), '-pix_fmt', 'yuv420p', '-profile:v', 'main',
                             '-movflags', '+faststart', str(video)], check=True)
        if video.stat().st_size <= 280_000:
            break
    assert 500 < poster.stat().st_size < 80_000
    assert 1_000 < video.stat().st_size <= 280_000
    for art in (poster, video):
        shutil.copyfile(art, ROOT/'web/assets'/art.name)
        print(art.name, art.stat().st_size, flush=True)

if __name__ == '__main__' and '--' not in sys.argv:
    run()
    sys.exit(0)

if __name__ == '__main__' and '--' in sys.argv:
    import bpy
    import numpy as np
    from mathutils import Vector

    preview = 'preview' in sys.argv[sys.argv.index('--')+1:]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    for api in ('OPTIX', 'CUDA', 'METAL', 'HIP'):
        try:
            prefs.compute_device_type = api
            prefs.refresh_devices()
            if any(d.type == api for d in prefs.devices):
                for device in prefs.devices:
                    device.use = device.type == api
                scene.cycles.device = 'GPU'
                break
        except (RuntimeError, TypeError):
            pass
    scene.cycles.samples = 32 if preview else 40
    scene.cycles.use_denoising = True
    if prefs.compute_device_type == 'OPTIX':
        scene.cycles.denoiser = 'OPTIX'
    scene.cycles.max_bounces = 5
    scene.cycles.glossy_bounces = 4
    scene.cycles.sample_clamp_indirect = 4
    scene.cycles.adaptive_threshold = .012
    scene.cycles.seed = 168
    scene.render.resolution_x = WIDTH
    scene.render.resolution_y = HEIGHT
    scene.render.resolution_percentage = 100
    scene.render.fps = FPS
    scene.render.film_transparent = False
    scene.render.use_motion_blur = not preview
    scene.render.motion_blur_shutter = .26
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGB'
    scene.view_settings.view_transform = 'AgX'
    scene.view_settings.look = 'AgX - Medium High Contrast'
    scene.view_settings.exposure = -.28

    def add(name, data):
        ob = bpy.data.objects.new(name, data)
        scene.collection.objects.link(ob)
        return ob

    def rgb(h):
        c = [int(h[i:i+2],16)/255 for i in (0,2,4)]
        return (*[x/12.92 if x<.04045 else ((x+.055)/1.055)**2.4 for x in c],1)

    world = bpy.data.worlds.new('Midnight atelier')
    scene.world = world
    world.use_nodes = True
    world.node_tree.nodes.get('Background').inputs[0].default_value = (.58,.67,1.,1.)
    world.node_tree.nodes.get('Background').inputs[1].default_value = .18

    def point_at(ob, loc):
        ob.rotation_euler = (Vector(loc)-ob.location).to_track_quat('-Z','Y').to_euler()

    lens = bpy.data.cameras.new('Checkout lens')
    camera = add('Payment terminal', lens)
    camera.location = (2.43,-7.55,3.8)
    point_at(camera, (0, 0, .985))
    lens.type = 'ORTHO'
    lens.ortho_scale = 4.93
    scene.camera = camera

    def light(label, loc, target, size, watts, tint):
        source = bpy.data.lights.new(label, 'AREA')
        source.shape = 'RECTANGLE'
        source.size, source.size_y = size
        source.energy = watts
        source.color = tint
        ob = add(label, source)
        ob.location = loc
        point_at(ob, target)

    light('Ivory softbox',(-1.9,-4.2,5.1),(0,0,.7),(5.2,3.4),480,(1,.89,.73))
    light('Long amber edge',(1.4,2.25,2.85),(0,0,.7),(3.8,1.3),395,(1,.47,.12))
    light('Slate fill',(4.2,-2.1,2.65),(0,0,.85),(1.6,3.1),161,(.58,.72,1.))
    light('Wide contour',(-4.3,.6,1.85),(0,0,.75),(1.2,3.2),78,(.62,.76,1.))

    def solid(label, color, rough, metal=0, coat=0):
        mat = bpy.data.materials.new(label)
        mat.use_nodes = True
        bs = mat.node_tree.nodes.get('Principled BSDF')
        bs.inputs['Base Color'].default_value = rgb(color)
        bs.inputs['Roughness'].default_value = rough
        bs.inputs['Metallic'].default_value = metal
        bs.inputs['Coat Weight'].default_value = coat
        return mat

    graphite = solid('Anodized graphite', '242830', .36, .65, .14)
    edge = solid('Smoke grey edge', '4a4b53', .4, .78)
    rim = solid('Satin bronze recess', '9c702f', .38, .77, .11)
    interior = solid('Matte interior wall', '100e0e', .51, .20)
    backdrop = solid('Midnight cyclorama', '161923', .58, .08)
    bpy.ops.mesh.primitive_plane_add(size=200, location=(0,0,-.045))
    bpy.context.object.data.materials.append(backdrop)

    def bevel(ob, radius, segments):
        if not radius:
            return
        mod = ob.modifiers.new('Machined chamfer', 'BEVEL')
        mod.width, mod.segments = radius, segments
        mod.affect = 'EDGES'
        bpy.context.view_layer.objects.active = ob
        bpy.ops.object.modifier_apply(modifier=mod.name)

    def box(label, dimensions, loc, radius, material=None):
        bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
        ob = bpy.context.object
        ob.name = label
        ob.dimensions = dimensions
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        bevel(ob, radius, 6)
        if material:
            ob.data.materials.append(material)
        return ob

    slot_y = -.018
    # The slot is cut into every layer. Coins fit through the physical aperture.
    cutter = box('Slot milling guide', (1.42,.335,1.82), (0,slot_y,.38), .151)
    cutter.hide_render = True

    def cut_slot(ob, radius):
        mod = ob.modifiers.new('Through slot', 'BOOLEAN')
        mod.operation, mod.object, mod.solver = 'DIFFERENCE', cutter, 'EXACT'
        bpy.context.view_layer.objects.active = ob
        bpy.ops.object.modifier_apply(modifier=mod.name)
        bevel(ob, radius, 3)
        for p in ob.data.polygons:
            p.use_smooth = True
        smooth = ob.modifiers.new('Surface normals', 'WEIGHTED_NORMAL')
        smooth.keep_sharp = True

    box('Counterweight', (2.97,1.28,.222), (0,0,.086), .10, interior)
    cut_slot(box('Continuous perimeter', (3.06,1.34,.067), (0,0,.192), .029, edge), 0)
    cut_slot(box('Terminal shell', (3.12,1.39,.338), (0,0,.368), .143, graphite), .017)
    cut_slot(box('Inlaid metal guide', (1.57,.467,.029), (0,slot_y,.527), .013, rim), .004)
    # Far end of the chute; no visible coin popping out below the shell.
    box('Chute lining', (1.68,.56,.08), (0,slot_y,.265), .023, interior)
    bpy.data.objects.remove(cutter, do_unlink=True)

    def coin_mesh():
        part = json.loads(MODEL.read_text(encoding='utf-8'))['parts'][0]
        if part['role'] != 'zec':
            raise ValueError('Studio coin geometry was not exported')
        def decode(k, stride, dtype=np.float32):
            return np.frombuffer(base64.b64decode(part[k]), dtype=dtype).reshape((-1,stride))
        mesh = bpy.data.meshes.new('ZEC · genuine raised dies and reed-milled edge')
        mesh.from_pydata(decode('verts',3).tolist(), [], decode('tris',3,np.int32).tolist())
        mesh.update()
        mesh.polygons.foreach_set('use_smooth', np.ones(len(mesh.polygons), dtype=bool))
        mesh.normals_split_custom_set_from_vertices(decode('normals',3).tolist())
        mesh.color_attributes.new('Pressed color', 'FLOAT_COLOR', 'POINT').data.foreach_set('color', decode('cols',4).ravel())
        mat = solid('Oxidized silver and stamped yellow gold', 'ffffff', .32, .91, .21)
        nt = mat.node_tree
        bs = nt.nodes.get('Principled BSDF')
        color = nt.nodes.new('ShaderNodeVertexColor')
        color.layer_name = 'Pressed color'
        nt.links.new(color.outputs[0], bs.inputs['Base Color'])
        tint = nt.nodes.new('ShaderNodeRGBToBW')
        nt.links.new(color.outputs[0], tint.inputs[0])
        ramp = nt.nodes.new('ShaderNodeValToRGB')
        ramp.color_ramp.elements[0].color = (.32,.32,.32,1)
        ramp.color_ramp.elements[1].color = (.22,.22,.22,1)
        ramp.color_ramp.elements[1].position = .35
        nt.links.new(tint.outputs[0], ramp.inputs[0])
        nt.links.new(ramp.outputs[0], bs.inputs['Roughness'])
        bs.inputs['Coat Roughness'].default_value = .16
        mesh.materials.append(mat)
        return mesh

    mesh = coin_mesh()
    # start, flight frames, lateral offset, height, in-plane spin, face spin
    entries = [(1, 16, -.26, 1.58, -.35, 1),
               (3, 21, .99, 2.85, .56, -1),
               (8, 21, -.91, 2.68, -.42, 1),
               (13, 20, .84, 2.81, .61, -1),
               (18, 19, -.57, 2.59, -.35, 1),
               (23, 19, .73, 2.72, .46, -1)]
    coins = [add('Minted ZEC %02d' % i, mesh) for i in range(len(entries))]
    for coin in coins:
        coin.scale = (.515,)*3

    def ease(t):
        t = min(1.,max(0.,t))
        return t*t*(3-2*t)

    def compose(frame):
        for i,(coin,(start,flight,x,height,roll,turn)) in enumerate(zip(coins,entries)):
            t = (frame-start)/flight
            coin.hide_render = t<0 or t>1
            if coin.hide_render:
                continue
            z = height - (height+.15) * (.125*t + .875*t*t)
            align = ease((height - z) / (height - 1.17))
            # Complete the flips before the reeded edge reaches the inlet.
            align_time = (-.125 + math.sqrt(.125**2 + 3.5*(height-1.17)/(height+.15)))/1.75
            fin = ease(t/align_time)
            tilt = (.19*math.sin(1.48 + 2.4*math.pi*t) + .36*math.sin(1.8*math.pi*t)) * (1.-align)
            coin.location = (x*(1.-align) + .046*math.sin(i+1.)*align,
                             slot_y+.29*math.sin(.8+1.35*i)*(1.-align) if i else slot_y,
                             z)
            coin.rotation_euler = (tilt, roll*(1.-align)+.30*math.sin(t*math.tau)*(1.-align),
                                   .43 + math.tau*fin*turn + .12*(1.-align))
    if not preview:
        for frame in range(1, FRAMES+1):
            compose(frame)
            for coin in coins:
                if not coin.hide_render:
                    coin.keyframe_insert(data_path='location', frame=frame)
                    coin.keyframe_insert(data_path='rotation_euler', frame=frame)
    frames = (1, 13, 23, 48) if preview else range(1, FRAMES+1)
    for frame in frames:
        scene.frame_set(frame)
        compose(frame)
        scene.render.filepath = str(OUT/('%04d.png' % frame))
        bpy.ops.render.render(write_still=True)