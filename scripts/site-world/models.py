"""Turns the bots' outlines into real 3D models for the site's world.

Run by models.mjs: blender -b --factory-startup -P models.py -- <work dir> <jobs file>

Each part is inflated as scripts/mascots/render.py does, given a back, fused
with the rest into one skin and thinned out. Normals are taken from the full
model, so a light mesh still shades like a smooth toy. Feet are left out: the
site draws and walks them itself. Writes <id>.bin (positions, normals, indices)
and <id>.json (counts, and how far the face stands out where features sit).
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

TRIS = 2400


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


for old in list(bpy.data.objects):
    bpy.data.objects.remove(old, do_unlink=True)

for job in json.load(open(os.path.join(WORK, sys.argv[sys.argv.index('--') + 2]))):
    made = []
    for i, part in enumerate(job['parts']):
        body = i == len(job['parts']) - 1
        ob, h = shell(read_mask(part), 0.66 if body else 0.85, 0.85, 0)
        made.append(ob)
    n = h.shape[0]
    at = lambda x, y: float(h[int((SPAN - (y - OFF[1])) / SPAN * n), int((x - OFF[0]) / SPAN * n)])  # noqa: E731
    bpy.ops.object.select_all(action='DESELECT')
    for ob in made:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = made[-1]
    bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    modify(ob, 'REMESH', mode='VOXEL', voxel_size=0.8, use_smooth_shade=True)
    modify(ob, 'SMOOTH', factor=0.6, iterations=6)
    full = ob.data
    tree = KDTree(len(full.vertices))
    for v in full.vertices:
        tree.insert(v.co, v.index)
    tree.balance()
    normals = [v.normal.copy() for v in full.vertices]
    modify(ob, 'TRIANGULATE')
    modify(ob, 'DECIMATE', ratio=min(1, TRIS / len(ob.data.polygons)))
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
    with open(os.path.join(WORK, f"{job['id']}.bin"), 'wb') as f:
        f.write(p.tobytes() + np.array(tri, dtype='<u2').tobytes() + m.tobytes())
    json.dump({
        'v': len(pos), 't': len(tri),
        'eye': round(at(24, 30), 2), 'mouth': round(at(32, 43), 2), 'neck': round(at(32, 52.5), 2), 'cheek': round(at(15.5, 40), 2),
    }, open(os.path.join(WORK, f"{job['id']}.json"), 'w'))
    bpy.data.objects.remove(ob, do_unlink=True)
    print('model', job['id'], len(pos), len(tri), flush=True)
