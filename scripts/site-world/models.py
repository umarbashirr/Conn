"""Turns the bots' outlines into real 3D models for the site's world.

Run by models.mjs: blender -b --factory-startup -P models.py -- <work dir> <jobs file>

Each part is inflated as scripts/mascots/render.py does and given a back. Parts
of one colour are fused into one skin and thinned out, and the screen is a skin
laid over the head it sits on. Normals are taken from the full model, so a light
mesh still shades like a smooth toy. Feet are left out: the site draws and walks
them itself. Writes <id>.bin (positions, normals, indices of each mesh) and
<id>.json (where each is, and how far the face stands out where features sit).
"""
import json
import os
import sys

import bpy
import numpy as np
from mathutils import Vector
from mathutils.kdtree import KDTree

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'mascots'))
from render import OFF, SPAN, WORK, inflate, read_mask  # noqa: E402

# How many triangles each colour of a bot may have.
TRIS = {'skin': 2200, 'screen': 520}
MORE = 380


def shell(mask, depth, back, z):
    """A closed skin: the inflated front, and a shallower back."""
    h, inside = inflate(mask)
    n = h.shape[0]
    top = h.max()
    h = top * depth * (1 - (1 - h / top) ** 1.7) ** 0.8
    ys, xs = np.nonzero(inside)
    idx = -np.ones((n, n), dtype=np.int64)
    idx[ys, xs] = np.arange(len(ys))
    # The rim, one cell wide, is shared by both sides, so the skin is closed.
    p = np.pad(inside, 1)
    rim = inside & ~(p[:-2, 1:-1] & p[2:, 1:-1] & p[1:-1, :-2] & p[1:-1, 2:] & p[:-2, :-2] & p[2:, 2:] & p[:-2, 2:] & p[2:, :-2])
    cell = SPAN / n
    hh = np.where(rim, 0, h)[ys, xs]
    x, y = (xs + .5) * cell - SPAN / 2, (ys + .5) * cell - SPAN / 2
    count = len(ys)
    on_rim = rim[ys, xs]
    second = np.where(on_rim, np.arange(count), np.arange(count) + count)
    co = np.concatenate([np.stack([x, y, hh + z], 1), np.stack([x, y, -hh * back + z], 1)])
    q = np.stack([idx[:-1, :-1], idx[:-1, 1:], idx[1:, 1:], idx[1:, :-1]], -1).reshape(-1, 4)
    q = q[(q >= 0).all(1)]
    faces = np.concatenate([q, second[q][:, ::-1]])
    me = bpy.data.meshes.new('part')
    me.from_pydata(co.tolist(), [], faces.tolist())
    me.update()
    ob = bpy.data.objects.new('part', me)
    bpy.context.collection.objects.link(ob)
    return ob, h


def modify(ob, kind, **set_):
    m = ob.modifiers.new(kind, kind)
    for k, v in set_.items():
        setattr(m, k, v)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.modifier_apply(modifier=m.name)


def over(z, inside):
    """An open skin over these cells, at the height given for each."""
    n = z.shape[0]
    ys, xs = np.nonzero(inside)
    idx = -np.ones((n, n), dtype=np.int64)
    idx[ys, xs] = np.arange(len(ys))
    cell = SPAN / n
    co = np.stack([(xs + .5) * cell - SPAN / 2, (ys + .5) * cell - SPAN / 2, z[ys, xs]], 1)
    q = np.stack([idx[:-1, :-1], idx[:-1, 1:], idx[1:, 1:], idx[1:, :-1]], -1).reshape(-1, 4)
    me = bpy.data.meshes.new('over')
    me.from_pydata(co.tolist(), [], q[(q >= 0).all(1)].tolist())
    me.update()
    ob = bpy.data.objects.new('over', me)
    bpy.context.collection.objects.link(ob)
    return ob


def fuse(made):
    bpy.ops.object.select_all(action='DESELECT')
    for ob in made:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = made[-1]
    bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    modify(ob, 'REMESH', mode='VOXEL', voxel_size=0.8, use_smooth_shade=True)
    modify(ob, 'SMOOTH', factor=0.6, iterations=5)
    return ob


def pack(ob, tris):
    """The thinned mesh as bytes, with the full one's normals."""
    full = ob.data
    tree = KDTree(len(full.vertices))
    for v in full.vertices:
        tree.insert(v.co, v.index)
    tree.balance()
    normals = [v.normal.copy() for v in full.vertices]
    modify(ob, 'TRIANGULATE')
    modify(ob, 'DECIMATE', ratio=min(1, tris / len(ob.data.polygons)))
    me = ob.data
    pos, nor = [], []
    for v in me.vertices:
        s = Vector((0, 0, 0))
        for _, k, _ in tree.find_n(v.co, 4):
            s += normals[k]
        # Back to the drawing's own axes: x from the middle, y up from the feet.
        pos.append((v.co.x + SPAN / 2 + OFF[0] - 32, 62 - (OFF[1] + SPAN / 2 - v.co.y), v.co.z))
        nor.append(tuple(s.normalized()))
    tri = [tuple(p.vertices) for p in me.polygons]
    p = np.round(np.array(pos) * 400).astype('<i2')
    m = np.round(np.array(nor) * 127).astype('i1')
    out = p.tobytes() + np.array(tri, dtype='<u2').tobytes() + m.tobytes()
    bpy.data.objects.remove(ob, do_unlink=True)
    return out + b'\0' * (-len(out) % 4), len(pos), len(tri)


for old in list(bpy.data.objects):
    bpy.data.objects.remove(old, do_unlink=True)

for job in json.load(open(os.path.join(WORK, sys.argv[sys.argv.index('--') + 2]))):
    colours, front, body = {}, None, None
    for part in job['parts']:
        mask = read_mask(part['mask'])
        ys, xs = np.nonzero(mask > .5)
        mid = (int(ys.mean()), int(xs.mean()))
        if front is None:
            front, body = np.zeros_like(mask), np.zeros_like(mask)
        z, depth = {'back': (-2, .85), 'body': (0, .66), 'front': (max(0, front[mid] - 2.5), .85)}[part['at']]
        if part['over']:  # the inside of an ear, laid in the ear
            z, depth = max(0, front[mid] - 1.2), .45
        ob, h = shell(mask, depth, .85, z)
        colours.setdefault(part['paint'], []).append(ob)
        top = np.where(h > 0, h + z, 0)
        front = np.maximum(front, top)
        if part['at'] == 'body':
            body = np.maximum(body, top)
    for part in job['grows']:
        ob, _ = shell(read_mask(part['mask']), .8, .8, part['lift'])
        colours.setdefault(part['paint'], []).append(ob)
    made = [(paint, fuse(obs)) for paint, obs in colours.items()]

    # The screen lies on the head, its rim tucked in.
    inside = read_mask(job['screen']) > .5
    p = np.pad(inside, 1)
    rim = inside & ~(p[:-2, 1:-1] & p[2:, 1:-1] & p[1:-1, :-2] & p[1:-1, 2:])
    z = body.copy()
    for _ in range(4):  # smooth, but never under the head
        for _ in range(16):
            z[1:-1, 1:-1] = (z[:-2, 1:-1] + z[2:, 1:-1] + z[1:-1, :-2] + z[1:-1, 2:]) / 4
        z = np.maximum(z, body - .1)
    glass = z + .7
    screen = over(np.where(rim, z - .2, glass), inside)
    modify(screen, 'SMOOTH', factor=0.5, iterations=12)
    made.append(('screen', screen))

    n = body.shape[0]
    at = lambda grid, x, y: float(grid[int((SPAN - (y - OFF[1])) / SPAN * n), int((x - OFF[0]) / SPAN * n)])  # noqa: E731
    face, neck = job['face'], job['neck']
    k, lean = face.get('k', 1), np.radians(face['rot'])
    eyes = []
    for side in (-7, 7):
        x, y = face['x'] + side * k * np.cos(lean), face['y'] + side * k * np.sin(lean)
        slope = (at(glass, x + 2, y) - at(glass, x - 2, y)) / 4
        eyes.append([round(x - 32, 2), round(62 - y, 2), round(at(glass, x, y), 2), round(-np.arctan(slope), 3)])
    meshes, blob = [], b''
    for paint, ob in made:
        data, v, t = pack(ob, TRIS.get(paint, MORE))
        meshes.append({'paint': paint, 'at': len(blob), 'v': v, 't': t})
        blob += data
    with open(os.path.join(WORK, f"{job['id']}.bin"), 'wb') as f:
        f.write(blob)
    json.dump({
        'meshes': meshes, 'eyes': eyes, 'eyeZ': round(at(glass, face['x'], face['y']), 2),
        'mouthZ': round(at(front, face['x'] - 9, face['y'] + 15), 2), 'neckZ': round(at(front, neck['x'], neck['y'] + 3), 2),
    }, open(os.path.join(WORK, f"{job['id']}.json"), 'w'))
    print('model', job['id'], len(blob), flush=True)
