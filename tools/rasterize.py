"""Rasterize an Overpass JSON dump onto the demo's 160 x 96 grid.

usage: python -I rasterize.py osm.json S W N E out.json name [shore.json]
shore.json: ways of a lake outline (e.g. Lake Michigan members), treated as coastline.
Cell codes: 'w' water, '3' urban, '2' town, '1' rural, '0' sparse.
"""
import json
import math
import sys

NX, NY = 160, 96
SPARSE, RURAL, TOWN, URBAN = 0, 1, 2, 3
NONE, WATER = 255, 9

LAND = {
    ("landuse", "commercial"): URBAN, ("landuse", "retail"): URBAN,
    ("landuse", "industrial"): URBAN, ("landuse", "railway"): URBAN,
    ("landuse", "residential"): TOWN,
    ("landuse", "farmland"): RURAL, ("landuse", "meadow"): RURAL, ("landuse", "grass"): RURAL,
    ("landuse", "cemetery"): RURAL, ("landuse", "recreation_ground"): RURAL,
    ("leisure", "park"): RURAL, ("leisure", "golf_course"): RURAL,
    ("landuse", "forest"): SPARSE, ("natural", "wood"): SPARSE, ("natural", "wetland"): SPARSE,
    ("natural", "scrub"): SPARSE, ("natural", "grassland"): SPARSE, ("leisure", "nature_reserve"): SPARSE,
}


def main():
    src, S, W, N, E, out, name = sys.argv[1], *map(float, sys.argv[2:6]), sys.argv[6], sys.argv[7]
    els = json.load(open(src, encoding="utf-8"))["elements"]
    shore = []
    if len(sys.argv) > 8:
        shore = [e for e in json.load(open(sys.argv[8], encoding="utf-8"))["elements"] if e["type"] == "way"]

    def xy(p):
        return ((p["lon"] - W) / (E - W) * NX, (N - p["lat"]) / (N - S) * NY)

    def chain(parts):
        """Join polylines end to end into as few chains as possible."""
        parts = [p[:] for p in parts if len(p) > 1]
        out_ = []
        while parts:
            cur = parts.pop()
            grown = True
            while grown:
                grown = False
                for i, p in enumerate(parts):
                    if p[0] == cur[-1]: cur += p[1:]
                    elif p[-1] == cur[-1]: cur += p[::-1][1:]
                    elif p[-1] == cur[0]: cur = p + cur[1:]
                    elif p[0] == cur[0]: cur = p[::-1] + cur[1:]
                    else: continue
                    parts.pop(i)
                    grown = True
                    break
            out_.append(cur)
        return out_

    def fill(rings):
        """Even-odd scanline fill; returns the set of covered cells."""
        cells = set()
        for j in range(NY):
            y = j + 0.5
            xs = []
            for r in rings:
                for (x1, y1), (x2, y2) in zip(r, r[1:]):
                    if (y1 <= y < y2) or (y2 <= y < y1):
                        xs.append(x1 + (y - y1) * (x2 - x1) / (y2 - y1))
            xs.sort()
            for a, b in zip(xs[0::2], xs[1::2]):
                for i in range(max(0, math.ceil(a - 0.5)), min(NX, math.floor(b - 0.5) + 1)):
                    cells.add((i, j))
        return cells

    def coverage(rings, ss=4):
        """Fraction of each cell inside the rings, from ss x ss subsamples."""
        cov = {}
        for js in range(NY * ss):
            y = (js + 0.5) / ss
            xs = []
            for r in rings:
                for (x1, y1), (x2, y2) in zip(r, r[1:]):
                    if (y1 <= y < y2) or (y2 <= y < y1):
                        xs.append(x1 + (y - y1) * (x2 - x1) / (y2 - y1))
            xs.sort()
            for a, b in zip(xs[0::2], xs[1::2]):
                for i_s in range(max(0, math.ceil(a * ss - 0.5)), min(NX * ss, math.floor(b * ss - 0.5) + 1)):
                    c = (i_s // ss, js // ss)
                    cov[c] = cov.get(c, 0) + 1 / ss ** 2
        return cov

    def line_cells(pts, half=0.55):
        cells = set()
        for (x1, y1), (x2, y2) in zip(pts, pts[1:]):
            n = max(1, int(math.hypot(x2 - x1, y2 - y1) * 4))
            for s in range(n + 1):
                x, y = x1 + (x2 - x1) * s / n, y1 + (y2 - y1) * s / n
                for j in range(int(y - 1), int(y + 2)):
                    for i in range(int(x - 1), int(x + 2)):
                        if 0 <= i < NX and 0 <= j < NY and math.hypot(i + 0.5 - x, j + 0.5 - y) <= half + 0.2:
                            cells.add((i, j))
        return cells

    polys = []  # (area, code, cells, name)
    rivers = []
    coast = [[(round(p["lon"], 7), round(p["lat"], 7)) for p in e["geometry"]] for e in shore]
    for el in els:
        tags = el.get("tags", {})
        if el["type"] == "way":
            pts = [(round(p["lon"], 7), round(p["lat"], 7)) for p in el.get("geometry", [])]
            pxy = [xy({"lon": a, "lat": b}) for a, b in pts]
            if tags.get("natural") == "coastline":
                coast.append(pts)
                continue
            if tags.get("waterway") in ("river", "canal"):
                rivers.append((pxy, tags.get("name", "")))
                continue
            if len(pts) < 4 or pts[0] != pts[-1]:
                continue
            rings = [pxy]
        else:
            members = [m for m in el.get("members", []) if m.get("type") == "way" and m.get("geometry")]
            parts = [[(round(p["lon"], 7), round(p["lat"], 7)) for p in m["geometry"]] for m in members]
            rings = [[xy({"lon": a, "lat": b}) for a, b in c] for c in chain(parts) if c[0] == c[-1]]
            if not rings:
                continue
        if tags.get("natural") == "water" or tags.get("waterway") == "riverbank":
            code = WATER
        else:
            code = next((v for (k, val), v in LAND.items() if tags.get(k) == val), None)
            if code is None:
                continue
        if code == WATER:
            # water narrower than about half a cell (60 m) is bridged and crossable at this scale
            cells = {c for c, f in coverage(rings).items() if f >= 0.5}
        else:
            cells = fill(rings)
        if cells:
            polys.append((len(cells), code, cells, tags.get("name", "")))

    grid = [[NONE] * NX for _ in range(NY)]
    # larger polygons first, so a park inside a residential area wins
    for _, code, cells, _ in sorted((p for p in polys if p[1] != WATER), key=lambda p: -p[0]):
        for i, j in cells:
            grid[j][i] = code

    water = set()
    for _, code, cells, _ in polys:
        if code == WATER:
            water |= cells

    lake_cells = set()
    if coast:
        # close each shoreline chain far to the east (Lake Michigan side); even-odd fill ignores direction
        # union per chain so overlapping fragments don't cancel
        for c in chain(coast):
            pxy = [xy({"lon": a, "lat": b}) for a, b in c]
            if len(pxy) > 1:
                far = NX + 400
                lake_cells |= fill([pxy + [(far, pxy[-1][1]), (far, pxy[0][1]), pxy[0]]])
        water |= lake_cells

    for i, j in water:
        grid[j][i] = WATER

    # cells with no land-use polygon (streets, gaps) take the local majority class
    filled = [row[:] for row in grid]
    for j in range(NY):
        for i in range(NX):
            if grid[j][i] != NONE:
                continue
            votes = [0, 0, 0, 0]
            for jj in range(max(0, j - 4), min(NY, j + 5)):
                for ii in range(max(0, i - 4), min(NX, i + 5)):
                    c = grid[jj][ii]
                    if c in (0, 1, 2, 3):
                        votes[c] += 1
            filled[j][i] = RURAL if max(votes) == 0 else votes.index(max(votes))

    labels = []
    for size, code, cells, nm in polys:
        if code == WATER and nm and (size >= 60 or ("River" in nm and size >= 15)):
            labels.append({"name": nm, "x": sum(i + 0.5 for i, _ in cells) / size * 0.25,
                           "y": sum(j + 0.5 for _, j in cells) / size * 0.25, "size": size})
    by_name = {}
    for pxy, nm in rivers:
        if nm:
            by_name.setdefault(nm, set()).update(line_cells(pxy))
    for nm, cells in by_name.items():
        cells = {c for c in cells if c in water and c not in lake_cells}
        if len(cells) >= 25:
            # label at the river cell nearest the centroid, so curved rivers keep the label on the water
            cx = sum(i for i, _ in cells) / len(cells); cy = sum(j for _, j in cells) / len(cells)
            i, j = min(cells, key=lambda c: (c[0] - cx) ** 2 + (c[1] - cy) ** 2)
            labels.append({"name": nm, "x": (i + 0.5) * 0.25, "y": (j + 0.5) * 0.25, "size": len(cells), "river": True})
    if lake_cells:
        labels.append({"name": "Lake Michigan", "x": sum(i + 0.5 for i, _ in lake_cells) / len(lake_cells) * 0.25,
                       "y": sum(j + 0.5 for _, j in lake_cells) / len(lake_cells) * 0.25, "size": len(lake_cells)})
    seen, uniq = set(), []
    for lb in sorted(labels, key=lambda d: -d["size"]):
        if lb["name"] not in seen:
            seen.add(lb["name"])
            uniq.append({k: (round(v, 2) if isinstance(v, float) else v) for k, v in lb.items() if k != "size"})

    code = "".join("w" if c == WATER else str(c) for row in filled for c in row)
    json.dump({"name": name, "bbox": [S, W, N, E], "nx": NX, "ny": NY,
               "kmPerUnit": round((E - W) * 111.32 * math.cos(math.radians((N + S) / 2)) / 40, 4),
               "cells": code, "labels": uniq[:8]}, open(out, "w", encoding="utf-8"))
    counts = {k: code.count(k) for k in "w0123"}
    print(name, counts, [l["name"] for l in uniq[:8]])
    for j in range(0, NY, 3):
        print("".join({"w": "~", "0": ".", "1": ",", "2": "o", "3": "#"}[code[j * NX + i]] for i in range(0, NX, 2)))


main()
