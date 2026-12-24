"""Blows the bots' outlines up into soft toys and renders the light on them.

Run by build.mjs: blender -b --factory-startup -P render.py -- <work dir> <jobs file>

The jobs file is [{"id", "eyes", "parts": [{"mask", "depth", "z"}]}], the parts
back to front, so a body comes last. Each job is rendered twice from
the front: <id>-light.png, how much of its own colour each point shows (a white
matte toy), and <id>-shine.png, the white reflections on top (a black glossy
one). build.mjs folds the two into one picture that sits over any colour.
"""
import json
import os
import sys

import bpy
import numpy as np

WORK = sys.argv[sys.argv.index('--') + 1]
PX = 288          # rendered picture
SPAN = 88.0       # units across, RENDER.size in bot-bodies.js
EYES = [(24, 30), (40, 30)]
OFF = (-12.0, -14.0)
AMBIENT = {'light': 0.27, 'shine': 0.04}  # a bright room would fog the colour


def read_mask(path):
    img = bpy.data.images.load(path, check_existing=False)
    img.colorspace_settings.name = 'Non-Color'
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    return px.reshape(h, w, 4)[:, :, 0]  # row 0 is the bottom


def inflate(mask):
    """Height of a balloon in this outline: del2 u = -4 inside, 0 outside, and
    its root, which for a circle is exactly half a ball."""
    n = mask.shape[0]
    levels = [n // 8, n // 4, n // 2, n]
    u = np.zeros((levels[0], levels[0]), dtype=np.float32)
    for size in levels:
        k = n // size
        inside = mask.reshape(size, k, size, k).mean(axis=(1, 3)) > 0.5
        if u.shape[0] != size:
            u = np.repeat(np.repeat(u, 2, 0), 2, 1)
        u *= inside
        f = 4.0 * (SPAN / size) ** 2
        for _ in range({levels[0]: 2500, levels[1]: 800, levels[2]: 300, levels[3]: 160}[size]):
            v = np.zeros_like(u)
            v[1:-1, 1:-1] = (u[:-2, 1:-1] + u[2:, 1:-1] + u[1:-1, :-2] + u[1:-1, 2:] + f) / 4
            u = v * inside
    return np.sqrt(u), u > 0


def toy(name, mask, depth, z):
    h, inside = inflate(mask)
    n = h.shape[0]
    top = h.max()
    # Flatter in front than a ball, round at the edge: a face to look at.
    t = h / top
    h = top * depth * (1 - (1 - t) ** 1.7) ** 0.8
    idx = -np.ones((n, n), dtype=np.int64)
    ys, xs = np.nonzero(inside)
    idx[ys, xs] = np.arange(len(ys))
    cell = SPAN / n
    co = np.stack([(xs + .5) * cell - SPAN / 2, (ys + .5) * cell - SPAN / 2, h[ys, xs] + z], 1).astype(np.float32)
    q = np.stack([idx[:-1, :-1], idx[:-1, 1:], idx[1:, 1:], idx[1:, :-1]], -1).reshape(-1, 4)
    q = q[(q >= 0).all(1)]
    me = bpy.data.meshes.new(name)
    me.from_pydata(co.tolist(), [], q.tolist())
    me.polygons.foreach_set('use_smooth', np.ones(len(me.polygons), dtype=bool))
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    return ob, h, inside


def material(name, shine):
    m = bpy.data.materials.new(name)
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    if shine:
        b = nt.nodes.new('ShaderNodeBsdfPrincipled')
        b.inputs['Base Color'].default_value = (0, 0, 0, 1)
        b.inputs['Roughness'].default_value = 0.3
        b.inputs['Coat Weight'].default_value = 0.8
        b.inputs['Coat Roughness'].default_value = 0.12
    else:
        b = nt.nodes.new('ShaderNodeBsdfDiffuse')
        b.inputs['Color'].default_value = (.82, .82, .82, 1)
    nt.links.new(b.outputs[0], out.inputs[0])
    return m


def light(name, loc, size, power, aim=(0, 0, 8)):
    from mathutils import Vector
    d = bpy.data.lights.new(name, 'AREA')
    d.shape, d.size, d.energy = 'DISK', size, power
    ob = bpy.data.objects.new(name, d)
    ob.location = loc
    ob.rotation_euler = (Vector(aim) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.collection.objects.link(ob)


def stage():
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    s.cycles.device = 'CPU'
    s.cycles.samples = 16
    s.cycles.use_denoising = True
    s.cycles.max_bounces = 3
    s.render.threads_mode = 'FIXED'
    s.render.threads = int(os.environ.get('MASCOT_THREADS', '4'))
    s.render.resolution_x = s.render.resolution_y = PX
    s.render.film_transparent = True
    s.render.image_settings.file_format = 'PNG'
    s.render.image_settings.color_mode = 'RGBA'
    s.render.image_settings.color_depth = '16'
    s.view_settings.view_transform = 'Standard'
    s.world = s.world or bpy.data.worlds.new('World')
    bg = s.world.node_tree.nodes.get('Background') or s.world.node_tree.nodes.new('ShaderNodeBackground')
    bg.inputs[0].default_value = (1, 1, 1, 1)
    bg.inputs[1].default_value = AMBIENT['light']
    cam = bpy.data.cameras.new('cam')
    cam.type, cam.ortho_scale = 'ORTHO', SPAN
    ob = bpy.data.objects.new('cam', cam)
    ob.location = (0, 0, 200)
    cam.clip_end = 500
    bpy.context.collection.objects.link(ob)
    s.camera = ob
    light('key', (-52, 78, 92), 46, 100000)
    light('fill', (80, 20, 70), 60, 15000)
    light('rim', (50, -72, 18), 36, 20000)


def main():
    jobs = json.load(open(os.path.join(WORK, sys.argv[sys.argv.index('--') + 2])))
    stage()
    s = bpy.context.scene
    mats = {'light': material('light', False), 'shine': material('shine', True)}
    for job in jobs:
        made = []
        for i, p in enumerate(job['parts']):
            ob, h, _ = toy(f'part{i}', read_mask(p['mask']), p['depth'], p['z'])
            made.append(ob)
        front = job['parts'][-1]['z']
        # The eyes are drawn live, so they stay out of the picture and only
        # press their soft shade into the face.
        if job['eyes']:
            for x, y in EYES:
                gx, gy = x - OFF[0], SPAN - (y - OFF[1])
                n = h.shape[0]
                at = h[int(gy / SPAN * n), int(gx / SPAN * n)] + front
                bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=24, location=(gx - SPAN / 2, gy - SPAN / 2, at))
                e = bpy.context.object
                e.scale = (5.6, 6.6, 2.6)
                e.visible_camera = False
                made.append(e)
        for look, mat in mats.items():
            next(n for n in s.world.node_tree.nodes if n.type == 'BACKGROUND').inputs[1].default_value = AMBIENT[look]
            for ob in made:
                ob.data.materials.clear()
                ob.data.materials.append(mat)
            s.render.filepath = os.path.join(WORK, f"{job['id']}-{look}.png")
            bpy.ops.render.render(write_still=True)
        for ob in made:
            bpy.data.objects.remove(ob, do_unlink=True)
        print('rendered', job['id'], flush=True)


if __name__ == '__main__':
    main()
