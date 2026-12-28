# Rebuilding Davos and Bermuda

Both worlds are built from open data. Nothing needs a key, and the downloads stay out of the repository.

```bash
pip install numpy scipy shapely pillow tifffile imagecodecs
```

```bash
python3 packages/world/scripts/fetch-worlds.py ~/worlds-cache
```

```bash
python3 packages/world/scripts/build-davos-terrain.py ~/worlds-cache
```

```bash
python3 packages/world/scripts/build-bermuda.py ~/worlds-cache
```

- `build-davos-terrain.py`: real ground (swissALTI3D), walls and roofs (swissBUILDINGS3D), © swisstopo. It
  re-seats pavilions, portals, stops and trees on them.
- `build-bermuda.py`: the whole island (OpenStreetMap, AWS Terrain Tiles) around the 2017 Ariel Sands
  scene, which it always reads from `data/bermuda.unity-island.*`.
- `build-osm-town.py`: Davos footprints and streets from OpenStreetMap. Run it first if the town changes.

Who hosts where in Davos is in `data/davos-venues.json`. Edit that file as hosts are announced: signs,
places to go and the places agents know all follow it.
