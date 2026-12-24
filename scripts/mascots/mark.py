"""Renders Conn's logo: the orange bubble bot as a soft toy, from the front.

Run by mark.mjs: blender -b --factory-startup -P mark.py -- <work dir>
The outline comes from src/shared/conn-mark.js, so the 3D logo and the flat one
have the same shape. Units are the mark's own, y pointing down in it.
"""
import json
import math
import os
import sys

import bpy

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


def plastic(name, colour, rough=.36, coat=.35, glow=0, gloss=.5):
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


def ball(x, y, z, sx, sy, sz, mat, lean=0):
    gx, gy = at(x, y)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=96, ring_count=48, location=(gx, gy, z), rotation=(0, 0, lean))
    ob = bpy.context.object
    ob.scale = (sx, sy, sz)
    bpy.ops.object.shade_smooth()
    ob.data.materials.append(mat)
    return ob


def tube(points, r, mat):
    c = bpy.data.curves.new('tube', 'CURVE')
    c.dimensions, c.bevel_depth, c.bevel_resolution, c.use_fill_caps = '3D', r, 12, True
    s = c.splines.new('POLY')
    s.points.add(len(points) - 1)
    for p, (x, y, z) in zip(s.points, points):
        gx, gy = at(x, y)
        p.co = (gx, gy, z, 1)
    ob = bpy.data.objects.new('tube', c)
    bpy.context.collection.objects.link(ob)
    c.materials.append(mat)
    for x, y, z in (points[0], points[-1]):
        ball(x, y, z, r, r, r, mat)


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
cheek = plastic('cheek', '#ff2350', .5, 0, .35, .1)
white = plastic('white', '#ffffff', .18, .6, .12)
ink = plastic('ink', job['ink'], .12, .8)
glint = plastic('glint', '#ffffff', .3, 0, 1.0)

body, h, _ = R.toy('body', R.read_mask(job['mask']), .72, 0)
sub = body.modifiers.new('soft', 'SMOOTH')
sub.factor, sub.iterations = .5, 6
body.data.materials.append(orange)
n = h.shape[0]


def front(x, y):
    """How far the face stands out at this point."""
    gx, gy = at(x, y)
    return float(h[int((gy + SPAN / 2) / SPAN * n), int((gx + SPAN / 2) / SPAN * n)])


tube([(32, 14, 5), (32, -3, 5)], 2.7, orange)
ball(32, -4.6, 5.5, 6, 6, 6, orange)
for x in job['eyes']:
    z = front(x, 29)
    ball(x, 29, z, 8, 9.4, 3.8, white)
    ball(x + .9, 30, z + 2.6, 5.3, 5.8, 2.1, ink)
    ball(x + 3, 27.2, z + 4.7, 1.9, 1.9, .5, glint)
    ball(x - .9, 32.6, z + 4.6, .9, .9, .3, glint)
    side = -1 if x < 32 else 1
    cx = x + side * 5.5
    ball(cx, 42.2, front(cx, 42.2) - .3, 4, 2.7, 1.1, cheek)
smile = []
for i in range(25):
    t = i / 24
    x = 27 + 10 * t
    y = 44 + 4.6 * 2 * t * (1 - t)
    smile.append((x, y, front(x, y) + .1))
tube(smile, 1.5, ink)

s.render.filepath = os.path.join(R.WORK, 'mark.png')
bpy.ops.render.render(write_still=True)
