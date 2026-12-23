# /// script
# requires-python = ">=3.10"
# dependencies = ["pyshp==3.0.3"]
# ///
"""Turns the state's address points into the lookup file that checkBoundaryFile.ts places voters with.

Install uv (https://docs.astral.sh/uv/), which fetches the pinned library. Download
https://gisdata.ny.gov/GISData/State/Address_Points/Address_Points_Monroe.shp.zip, then in apps/frontend:

    uv run scripts/buildAddressPoints.py path/to/Address_Points_Monroe.shp.zip /tmp/address-points.json

The output is public data (CC0) and can be rebuilt, so don't commit it.
Its format is described in src/lib/boundaries/addressPoints.ts.
"""

import argparse
import json
import zipfile
from pathlib import Path

import shapefile

FIELDS = ["AddressNum", "CompleteSt", "ZipCode"]


def main():
    parser = argparse.ArgumentParser(description="Build the address lookup file from the state's address points.")
    parser.add_argument("shapefile_zip", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()

    with zipfile.ZipFile(args.shapefile_zip) as archive:
        projections = [archive.read(n).decode() for n in archive.namelist() if n.endswith(".prj")]
    if len(projections) != 1 or "NAD_1983_UTM_Zone_18N" not in projections[0]:
        raise SystemExit("Expected one shapefile, in NAD 1983 / UTM zone 18N")

    points = []
    with shapefile.Reader(str(args.shapefile_zip)) as reader:
        for item in reader.iterShapeRecords(fields=FIELDS):
            number, street, zip_code = (item.record[f] for f in FIELDS)
            if not number or not street or not item.shape.points:
                continue
            x, y = item.shape.points[0]
            points.append([int(number), street, zip_code or "", round(x, 1), round(y, 1)])
        total = len(reader)

    args.output.write_text(json.dumps({"crs": "EPSG:26918", "points": points}, separators=(",", ":")) + "\n")
    print(f"{args.output}: {len(points)} of {total} address points")


if __name__ == "__main__":
    main()
