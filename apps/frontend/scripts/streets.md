# The street map's files

The committee map can be drawn over streets (`src/app/committees/workspace/map/streets/`). It reads two sets of files.

## District outlines

`public/boundaries/<name>.lnglat.json`, committed. `buildBoundaryFile.py` writes it beside each boundary file; its docstring has the command.

## Streets, fonts, icons and stylesheet

One folder, which `NEXT_PUBLIC_STREETS_URL` names. It is about 21 MB and never committed: `public/streets/` is gitignored.
To make it, from `apps/frontend` with Go installed (use a recent day's build from https://maps.protomaps.com/builds):

```bash
mkdir -p public/streets/sprites
go run github.com/protomaps/go-pmtiles@v1.31.2 extract https://build.protomaps.com/20261230.pmtiles \
  public/streets/monroe.pmtiles --bbox=-78.0089,42.9308,-77.3633,43.3846 --maxzoom=15

ASSETS=https://raw.githubusercontent.com/protomaps/basemaps-assets/028c18f713baecad011301ff7a69acc39bcc2ae7
for font in Regular Medium Italic; do
  for range in 0-255 256-511 7680-7935 8192-8447; do
    curl -f --create-dirs -o "public/streets/fonts/Noto Sans $font/$range.pbf" "$ASSETS/fonts/Noto%20Sans%20$font/$range.pbf"
  done
done
curl -f -o public/streets/fonts/OFL.txt "$ASSETS/fonts/OFL.txt"
for file in light.json light.png light@2x.json light@2x.png; do
  curl -f -o "public/streets/sprites/$file" "$ASSETS/sprites/v4/$file"
done
cp node_modules/maplibre-gl/dist/maplibre-gl.css public/streets/
```

`maplibre-gl.css` must match the installed `maplibre-gl`. Copy it again, here and to any other host, when that package is upgraded.

The box is also `STREETS_BOX` in `streetsModel.ts`, where the map stops panning. Change both together.

Then run the frontend with `NEXT_PUBLIC_STREETS_URL=/streets`, sign in as a Developer, open the map on `/committees` and turn on "Show streets".

A host other than the app's own must allow the app's origin (CORS), `Range` requests, and reading the `ETag` header.

## Licences

- Street data: OpenStreetMap, ODbL. "© OpenStreetMap" must stay visible on the map.
- Fonts: Noto Sans, SIL Open Font License (`fonts/OFL.txt`).
- Icons: from [protomaps/basemaps-assets](https://github.com/protomaps/basemaps-assets), derived from
  [tangrams/icons](https://github.com/tangrams/icons), MIT.
- `maplibre-gl.css`: MapLibre GL JS, BSD 3-Clause.
