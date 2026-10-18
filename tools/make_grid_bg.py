"""Rebuild a Figma-style rotated grid-paper background (40px pitch, ~2px #0059ff lines on #d9d9d9)
from a screenshot where only part of the grid is visible.

  make_grid_bg.py fit  in.png            -> prints fitted rotation + phases
  make_grid_bg.py make in.png out.png    -> fits then writes a clean 1280x720 background
"""
import sys, math
import numpy as np
from PIL import Image

PITCH, LINE_W = 40.0, 2.0
PIVOT = (640.0, 360.0)
BASE = np.array([217, 217, 217], float)
LINE = np.array([0, 89, 255], float)

def line_points(path):
    a = np.asarray(Image.open(path).convert("RGB")).astype(int)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    m = (b - r > 190) & (g < 140) & (r < 70)          # pure grid-line blue only (not the #334abe ink)
    ys, xs = np.nonzero(m)
    return xs + 0.5 - PIVOT[0], ys + 0.5 - PIVOT[1]

def coherence(X, Y, th):
    c, s = math.cos(th), math.sin(th)
    u = c * X + s * Y
    v = -s * X + c * Y
    zu = np.exp(2j * np.pi * u / PITCH).mean()
    zv = np.exp(2j * np.pi * v / PITCH).mean()
    return abs(zu) + abs(zv), zu, zv

def fit(path, guess_deg):
    X, Y = line_points(path)
    best = None
    for d in np.arange(guess_deg - 0.6, guess_deg + 0.6, 0.01):
        sc, zu, zv = coherence(X, Y, math.radians(d))
        if best is None or sc > best[0]:
            best = (sc, d, zu, zv)
    _, d, zu, zv = best
    pu = (np.angle(zu) / (2 * np.pi) * PITCH) % PITCH
    pv = (np.angle(zv) / (2 * np.pi) * PITCH) % PITCH
    return d, pu, pv

def render(deg, pu, pv, w=1280, h=720, ss=4, line_w=LINE_W):
    th = math.radians(deg); c, s = math.cos(th), math.sin(th)
    acc = np.zeros((h, w))
    for i in range(ss):
        for j in range(ss):
            X = np.arange(w)[None, :] + (i + 0.5) / ss - PIVOT[0]
            Y = np.arange(h)[:, None] + (j + 0.5) / ss - PIVOT[1]
            u = c * X + s * Y
            v = -s * X + c * Y
            du = np.abs(((u - pu + PITCH / 2) % PITCH) - PITCH / 2)
            dv = np.abs(((v - pv + PITCH / 2) % PITCH) - PITCH / 2)
            acc += ((du <= line_w / 2) | (dv <= line_w / 2))
    a = (acc / (ss * ss))[:, :, None]
    return (BASE * (1 - a) + LINE * a).round().astype(np.uint8)

if __name__ == "__main__":
    cmd, src = sys.argv[1], sys.argv[2]
    guess = float(sys.argv[3]) if len(sys.argv) > 3 else 5.0
    d, pu, pv = fit(src, guess)
    print(f"deg={d:.2f} pu={pu:.2f} pv={pv:.2f}")
    if cmd == "make":
        Image.fromarray(render(d, pu, pv)).save(sys.argv[4])
