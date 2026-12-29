#!/usr/bin/env python3
"""Build hydroquebec/map.json, the static layer of the Quebec grid page.

    python3 build_map.py ne_50m_admin_1_states_provinces_lakes.zip

Needs geopandas. Run by hand, only when grid.json or the map area changes.
Everything is projected here (Quebec Lambert, EPSG:32198) to kilometers with y down,
so the page needs no map library.

States and provinces come from one Natural Earth layer (public domain) and are written
as one flat list, sorted by name: nothing in the output says which country they are in.
"""
import json
import pathlib
import sys

import geopandas as gpd
from pyproj import Transformer
from shapely.geometry import box

HERE = pathlib.Path(__file__).resolve().parent
OUT = HERE.parent.parent / "hydroquebec" / "map.json"
VIEW = [-1150, -1235, 2400, 1575]  # x, y, width, height in km

# Name positions (lon, lat) for the regions that are large enough to carry one.
NAMES = {"Ontario": (-83.2, 49.6), "New York": (-76.3, 42.75), "Vermont": (-72.75, 44.0),
         "New Hampshire": (-71.4, 43.45), "Maine": (-69.0, 46.0), "Massachusetts": (-72.3, 42.36),
         "New Brunswick": (-66.4, 46.2), "Nova Scotia": (-63.5, 45.05), "Prince Edward Island": (-61.0, 46.75),
         "Newfoundland and Labrador": (-61.0, 52.75), "Québec": (-72.6, 51.6), "Pennsylvania": (-77.6, 41.3),
         "Connecticut": (-72.7, 41.6), "Michigan": (-84.6, 44.4)}

# The page is in French. Names that are not listed are the same in both languages.
FRENCH = {"New Brunswick": "Nouveau-Brunswick", "Newfoundland and Labrador": "Terre-Neuve-et-Labrador",
          "Nova Scotia": "Nouvelle-Écosse", "Prince Edward Island": "Île-du-Prince-Édouard", "Pennsylvania": "Pennsylvanie",
          "West Virginia": "Virginie-Occidentale"}

to_km = Transformer.from_crs(4326, 32198, always_xy=True)


def xy(lon, lat):
    x, y = to_km.transform(lon, lat)
    return [round(x / 1000, 1), round(-y / 1000, 1)]


def path(geom):
    d = []
    for poly in getattr(geom, "geoms", [geom]):
        if poly.geom_type != "Polygon":
            continue
        for ring in (poly.exterior, *poly.interiors):
            pts = []
            for x, y in ring.coords[:-1]:
                p = f"{x / 1000:.1f} {-y / 1000:.1f}"
                if not pts or p != pts[-1]:
                    pts.append(p)
            if len(pts) > 2:
                d.append("M" + "L".join(pts) + "Z")
    return "".join(d)


def main(source):
    grid = json.loads((HERE / "grid.json").read_text("utf-8"))
    land = gpd.read_file(f"zip://{pathlib.Path(source).resolve()}")
    land = land[land.adm0_a3.isin(["USA", "CAN"])][["name", "geometry"]].clip(box(-100, 34, -45, 66)).to_crs(32198)
    x, y, w, h = VIEW
    frame = box((x - 60) * 1000, -(y + h + 60) * 1000, (x + w + 60) * 1000, -(y - 60) * 1000)
    land = land.clip(frame)
    regions = []
    for name, geom in sorted(zip(land.name, land.geometry)):
        d = path(geom)
        if d:
            r = {"name": FRENCH.get(name, name), "d": d}
            if name in NAMES:
                r["at"] = xy(*NAMES[name])
            regions.append(r)

    subs = {s["id"]: s for s in grid["substations"]}
    data = {
        "view": VIEW,
        "regions": regions,
        "lines": [{"kind": ln["type"], "circuits": ln["circuits"], "tie": ln["to"].partition("border:")[2]
                   or ln["from"].partition("border:")[2],
                   "name": " – ".join(subs[e]["name"] for e in (ln["from"], ln["to"]) if e in subs),
                   "kv": ln["kv"], "pts": [xy(*c) for c in ln["coords"]]} for ln in grid["lines"]],
        "substations": [{"name": s["name"], "at": xy(s["lon"], s["lat"])} for s in grid["substations"]
                        if s["kind"] in ("735kV", "external")],
        "plants": [{"name": p["name"], "type": p["type"], "mw": p["mw"], "at": xy(p["lon"], p["lat"])}
                   for p in grid["plants"] + grid["wind"] + grid["solar"]],
        "ties": {t["id"]: xy(t["lon"], t["lat"]) for t in grid["interconnections"]},
    }
    OUT.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", "utf-8")
    print(OUT, OUT.stat().st_size, "bytes;", len(regions), "regions")


if __name__ == "__main__":
    main(sys.argv[1])
