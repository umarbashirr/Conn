"""Renders Conn's logo: the orange bubble bot as a soft toy, from the front.

Run by mark.mjs: blender -b --factory-startup -P mark.py -- <work dir>
The outline comes from src/shared/conn-mark.js, so the 3D logo and the flat one
have the same shape. Units are the mark's own, y pointing down in it.
"""
import json
import os
import sys

import bpy
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.dont_write_bytecode = True
import render as R  # noqa: E402

job = json.load(open(os.path.join(R.WORK, 'mark.json')))
SPAN = R.SPAN = job['span']
X0, Y0 = job['x'], job['y']


def lin(hex_):
    v = [int(hex_[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4 for c in v) + (1,)


def at(x, y):
    return x - X0 - SPAN / 2, SPAN / 2 - (y - Y0)


def plastic(name, colour, rough, coat, glow=0, gloss=.5):
    m = bpy.data.materials.new(name)
    nt = m.node_tree
    nt.nodes.clear()
    b = nt.nodes.new('ShaderNodeBsdfPrincipled')
    b.inputs['Base Color'].default_value = lin(colour)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Specular IOR Level'].default_value = gloss
    b.inputs['Coat Weight'].default_value = coat
    b.inputs['Coat Roughness'].default_value = .18
    if glow:
        b.inputs['Emission Color'].default_value = lin(colour)
        b.inputs['Emission Strength'].default_value = glow
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    nt.links.new(b.outputs[0], out.inputs[0])
    return m


def soften(m, r):
    """The mask with a soft edge, r cells wide each way."""
    for axis in (0, 1):
        c = np.cumsum(np.pad(m, [(r + 1, r) if a == axis else (0, 0) for a in (0, 1)], mode='edge'), axis=axis)
        n = m.shape[axis]
        m = (np.take(c, range(2 * r + 1, 2 * r + 1 + n), axis) - np.take(c, range(n), axis)) / (2 * r + 1)
    return m


def sheet(name, inside, z, mat):
    """A skin over these cells, at the height given for each."""
    n = z.shape[0]
    ys, xs = np.nonzero(inside)
    idx = -np.ones((n, n), dtype=np.int64)
    idx[ys, xs] = np.arange(len(ys))
    cell = SPAN / n
    co = np.stack([(xs + .5) * cell - SPAN / 2, (ys + .5) * cell - SPAN / 2, z[ys, xs]], 1)
    q = np.stack([idx[:-1, :-1], idx[:-1, 1:], idx[1:, 1:], idx[1:, :-1]], -1).reshape(-1, 4)
    me = bpy.data.meshes.new(name)
    me.from_pydata(co.tolist(), [], q[(q >= 0).all(1)].tolist())
    me.polygons.foreach_set('use_smooth', np.ones(len(me.polygons), dtype=bool))
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    me.materials.append(mat)
    return ob


R.stage()
s = bpy.context.scene
s.cycles.samples = 96
s.cycles.max_bounces = 6
s.render.resolution_x = s.render.resolution_y = job['px']
s.world.node_tree.nodes['Background'].inputs[1].default_value = .42
# The room lights the toy but is not mirrored in it, which would fog the orange.
s.world.cycles_visibility.glossy = False
s.camera.data.ortho_scale = SPAN

orange = plastic('orange', job['orange'], .34, .16, .42, .16)
ink = plastic('ink', job['ink'], .16, .7)
lit = plastic('lit', job['lit'], .5, 0, .25, 0)

h, inside = R.inflate(R.read_mask(job['body']))
top = h.max()
h = top * .72 * (1 - (1 - h / top) ** 1.7) ** .8
screen, eyes = R.read_mask(job['screen']), R.read_mask(job['eyes'])
# The screen sits in a soft hollow, and the eyes stand a little off it.
body = sheet('body', inside, h - 2.6 * soften(screen, 9), orange)
soft = body.modifiers.new('soft', 'SMOOTH')
soft.factor, soft.iterations = .5, 6
glass = h - 2.2 + 1.2 * soften(screen, 26)
sheet('screen', screen > .5, glass, ink)
sheet('eyes', eyes > .5, glass + .5 + .8 * soften(eyes, 7), lit)

# The antenna.
c = bpy.data.curves.new('stem', 'CURVE')
c.dimensions, c.bevel_depth, c.bevel_resolution = '3D', 2.7, 12
line = c.splines.new('POLY')
line.points.add(1)
for p, y in zip(line.points, (14, -3)):
    p.co = (*at(32, y), 5, 1)
stem = bpy.data.objects.new('stem', c)
bpy.context.collection.objects.link(stem)
c.materials.append(orange)
bpy.ops.mesh.primitive_uv_sphere_add(segments=96, ring_count=48, radius=6, location=(*at(32, -4.6), 5.5))
bpy.ops.object.shade_smooth()
bpy.context.object.data.materials.append(orange)

s.render.filepath = os.path.join(R.WORK, 'mark.png')
bpy.ops.render.render(write_still=True)
