# /// script
# requires-python = ">=3.10"
# dependencies = ["shapely==2.1.2", "pyshp==3.0.3", "pyproj==3.7.2"]
# ///
"""Builds a boundary file (public/boundaries/*.json) from the county's election district shapefile.

To rebuild monroe-2024-01-31.json, install uv (https://docs.astral.sh/uv/), which fetches the pinned libraries.
Download Monroe_ED-Fixed_01-31-2024.zip from https://www.monroecounty.gov/elections-maps, then in apps/frontend:

    uv run scripts/buildBoundaryFile.py path/to/Monroe_ED-Fixed_01-31-2024.zip public/boundaries/monroe-2024-01-31.json \
        --source https://www.monroecounty.gov/files/boe/Maps/Shapefiles/Monroe_ED-Fixed_01-31-2024.zip

It also writes the same outlines, unsimplified and in longitude and latitude, beside it: monroe-2024-01-31.lnglat.json.
Only the street map reads that one.

A published file never changes, because committee terms name it. Give redrawn boundaries a new file name.
The output formats are described in src/lib/boundaries/boundaryFile.ts and
src/app/committees/workspace/map/streets/lngLatFile.ts.
"""

import argparse
import collections
import hashlib
import json
import zipfile
from pathlib import Path

import shapefile
from pyproj import Transformer
from shapely import STRtree
from shapely.geometry import shape
from shapely.ops import polylabel, unary_union

# The same names as src/lib/lted/monroeTownCodes.ts.
TOWNS = {
    "005": "BRIGHTON",
    "010": "CHILI",
    "015": "CLARKSON",
    "017": "EAST ROCHESTER",
    "020": "GATES",
    "025": "GREECE",
    "030": "HAMLIN",
    "035": "HENRIETTA",
    "040": "IRONDEQUOIT",
    "045": "MENDON",
    "050": "OGDEN",
    "055": "PARMA",
    "060": "PENFIELD",
    "065": "PERINTON",
    "070": "PITTSFORD",
    "075": "RIGA",
    "080": "ROCHESTER",
    "085": "RUSH",
    "090": "SWEDEN",
    "095": "WEBSTER",
    "100": "WHEATLAND",
}

# All in metres.
ED_SIMPLIFY = 3
MERGED_SIMPLIFY = 4
MAX_GAP = 3  # Edges the county drew twice don't line up exactly.
MIN_SHARED_BORDER = 30

CRS = "EPSG:26918"
# pyproj's default ignores about a metre between NAD83 and WGS84. OpenStreetMap was measured against this conversion.
TO_LNGLAT = Transformer.from_crs(CRS, "EPSG:4326", always_xy=True)
LNGLAT_UNITS = 1_000_000  # per degree; one is about 0.1 m


def read_eds(path):
    """Full-detail shapes and towns, keyed by LTED code, and the file's (left, top) corner."""
    shapes, towns = {}, {}
    with zipfile.ZipFile(path) as archive:
        projections = [archive.read(n).decode() for n in archive.namelist() if n.endswith(".prj")]
    if len(projections) != 1 or "NAD_1983_UTM_Zone_18N" not in projections[0]:
        raise SystemExit("Expected one shapefile, in NAD 1983 / UTM zone 18N")
    with shapefile.Reader(path) as reader:
        for item in reader.iterShapeRecords():
            code = int(item.record["T_To_From_"])
            town_code, ld, ed = item.record["TWD"].split("/")
            if int(ld) * 1000 + int(ed) != code:
                raise SystemExit(f"ED {code}: TWD says {item.record['TWD']}")
            if code in shapes:
                raise SystemExit(f"ED {code} appears twice")
            # buffer(0) repairs self-crossing rings.
            shapes[code] = shape(item.shape.__geo_interface__).buffer(0)
            towns[code] = TOWNS[town_code]
        left, _, _, top = reader.bbox
    return dict(sorted(shapes.items())), towns, (round(left, 3), round(top, 3))


def parts_and_label(geometry):
    """The geometry's polygons, and the point farthest inside the largest with its distance to the edge."""
    parts = list(getattr(geometry, "geoms", [geometry]))
    largest = max(parts, key=lambda p: p.area)
    label = polylabel(largest, max(5, largest.area**0.5 / 100))
    return parts, label, round(label.distance(largest.boundary))


def outline(geometry, origin):
    left, top = origin

    def point(x, y):
        return round(x - left), round(top - y)

    def ring(coords):
        points = [point(x, y) for x, y in coords][:-1]
        path = ["M%d %d" % points[0]]
        for (px, py), (x, y) in zip(points, points[1:]):
            if (x, y) != (px, py):
                path.append("l%d %d" % (x - px, y - py))
        return "".join(path) + "z"

    parts, label, room = parts_and_label(geometry)
    x0, y0, x1, y1 = geometry.bounds
    return {
        "d": "".join(ring(r.coords) for p in parts for r in [p.exterior, *p.interiors]),
        "b": [*point(x0, y1), *point(x1, y0)],
        "c": [*point(label.x, label.y), room],
    }


def lnglat_outline(geometry):
    def units(xs, ys):
        lngs, lats = TO_LNGLAT.transform(xs, ys)
        return [(round(lng * LNGLAT_UNITS), round(lat * LNGLAT_UNITS)) for lng, lat in zip(lngs, lats)]

    def ring(coords):
        points = units(*coords.xy)
        flat = [*points[0]]
        for (px, py), (x, y) in zip(points, points[1:]):
            if (x, y) != (px, py):
                flat += [x - px, y - py]
        return flat

    parts, label, room = parts_and_label(geometry)
    return {
        "p": [[ring(r.coords) for r in [p.exterior, *p.interiors]] for p in parts],
        "c": [*units([label.x], [label.y])[0], room],
    }


def merged(shapes, key):
    groups = collections.defaultdict(list)
    for code, geometry in shapes.items():
        # Growing then shrinking closes the gaps between EDs.
        groups[key(code)].append(geometry.buffer(MAX_GAP, join_style="mitre"))
    return {
        name: unary_union(group).buffer(-MAX_GAP, join_style="mitre") for name, group in sorted(groups.items())
    }


def merged_outlines(merged_shapes, origin):
    return {name: outline(g.simplify(MERGED_SIMPLIFY), origin) for name, g in merged_shapes.items()}


def neighbor_pairs(shapes):
    codes, geometries = list(shapes), list(shapes.values())
    grown = [g.buffer(MAX_GAP) for g in geometries]
    pairs = []
    for i, j in STRtree(geometries).query(geometries, predicate="dwithin", distance=MAX_GAP).T:
        if codes[i] >= codes[j]:
            continue
        shared = min(
            geometries[i].boundary.intersection(grown[j]).length,
            geometries[j].boundary.intersection(grown[i]).length,
        )
        # The grown shape also covers MAX_GAP of border past each end of the shared stretch.
        if shared - 2 * MAX_GAP >= MIN_SHARED_BORDER:
            pairs.append([codes[i], codes[j]])
    return sorted(pairs)


def main():
    parser = argparse.ArgumentParser(description="Build a boundary file from the county's ED shapefile.")
    parser.add_argument("shapefile_zip", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--source", required=True, help="URL the zip was downloaded from")
    args = parser.parse_args()

    shapes, towns, origin = read_eds(args.shapefile_zip)
    merged_towns = merged(shapes, lambda code: towns[code])
    merged_areas = merged(shapes, lambda code: f"{towns[code]}|{code // 1000}")
    result = {
        "source": {
            "url": args.source,
            "sha256": hashlib.sha256(args.shapefile_zip.read_bytes()).hexdigest(),
        },
        "crs": CRS,
        "origin": origin,
        "eds": {
            str(code): {"town": towns[code], **outline(g.simplify(ED_SIMPLIFY), origin)}
            for code, g in shapes.items()
        },
        "towns": merged_outlines(merged_towns, origin),
        "areas": merged_outlines(merged_areas, origin),
        "neighbors": neighbor_pairs(shapes),
    }
    lnglat = {
        "eds": {str(code): lnglat_outline(g) for code, g in shapes.items()},
        "towns": {name: lnglat_outline(g) for name, g in merged_towns.items()},
        # A town with one LD has the same outline as its area.
        "areas": {
            name: lnglat_outline(g)
            for name, g in merged_areas.items()
            if sum(other.split("|")[0] == name.split("|")[0] for other in merged_areas) > 1
        },
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    for path, content in ((args.output, result), (args.output.with_suffix(".lnglat.json"), lnglat)):
        path.write_text(json.dumps(content, separators=(",", ":")) + "\n")
    print(f"{args.output}: {len(shapes)} EDs, {len(result['towns'])} towns, "
          f"{len(result['areas'])} areas, {len(result['neighbors'])} neighbor pairs")


if __name__ == "__main__":
    main()
