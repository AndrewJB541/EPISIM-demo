# Map data

`madison.json` and `milwaukee.json` are OpenStreetMap extracts, rasterised onto the page's
160 × 96 grid (125 m cells, about 20 × 12 km).

| city      | bounding box (S, W, N, E)          |
|-----------|------------------------------------|
| Madison   | 43.021, −89.507, 43.129, −89.261   |
| Milwaukee | 42.985, −88.030, 43.093, −87.784   |

Each cell is one character of `cells`, row by row from the north-west corner:

| code | class  | OpenStreetMap tags |
|------|--------|--------------------|
| `w`  | water  | `natural=water`, `waterway=riverbank` covering at least half a cell (narrower streams are bridged and left out), Lake Michigan from its shoreline |
| `3`  | urban  | `landuse=commercial/retail/industrial/railway` |
| `2`  | town   | `landuse=residential` |
| `1`  | rural  | `landuse=farmland/meadow/grass/cemetery/recreation_ground`, `leisure=park/golf_course` |
| `0`  | sparse | `landuse=forest`, `natural=wood/wetland/scrub/grassland`, `leisure=nature_reserve` |

Polygons were filled by scanline. Where they overlap, the smaller one wins, so a park inside a
neighbourhood stays a park. Cells with no land-use polygon (mostly streets) take the most
common class within 500 m. `labels` gives names and positions for the larger lakes and rivers.
The data were fetched through the Overpass API in December 2026 and converted with
[`tools/rasterize.py`](../tools/rasterize.py).

© OpenStreetMap contributors. Available under the
[Open Database License](https://www.openstreetmap.org/copyright).
