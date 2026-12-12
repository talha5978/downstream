#!/usr/bin/env python3
"""Export static valley assets to web/public/data/<valley>/."""

from __future__ import annotations

import argparse
import gzip
import json
import math
from pathlib import Path
import struct
import time

import numpy as np
from PIL import Image
from pyproj import Transformer
import rasterio
import requests
from scipy.spatial import cKDTree
import yaml

OVERPASS_ENDPOINTS = [
    "https://overpass.openstreetmap.fr/api/interpreter",
    "https://overpass-api.de/api/interpreter",
    "https://z.overpass-api.de/api/interpreter",
    "https://lz4.overpass-api.de/api/interpreter",
]

def load_config(config_path: Path) -> dict:
    with config_path.open("r", encoding="utf-8") as f:
        return yaml.safe_load(f)


def fetch_osm_villages(
    bbox: list[float], cache_path: Path, refresh: bool = False
) -> list[dict]:
    """Fetch place=village|hamlet|town|suburb nodes from OSM Overpass with local cache."""
    if cache_path.exists() and not refresh:
        cached = json.loads(cache_path.read_text(encoding="utf-8"))
        print(f"  [osm cache] {len(cached)} raw places from {cache_path.name}")
        return cached

    min_lon, min_lat, max_lon, max_lat = bbox
    query = (
        f"[out:json][timeout:45];"
        f"("
        f'node["place"~"^(village|hamlet|town|locality)$"]({min_lat},{min_lon},{max_lat},{max_lon});'
        f");"
        f"out body;"
    )
    headers = {"User-Agent": "DownstreamGLOF/0.1 (student hackathon project)"}

    last_err: Exception | None = None
    for attempt in range(1, 3):
        for endpoint in OVERPASS_ENDPOINTS:
            try:
                print(f"  [osm fetch] (try {attempt}) {endpoint}")
                resp = requests.post(
                    endpoint, data={"data": query}, headers=headers, timeout=50
                )
                resp.raise_for_status()
                elements = resp.json().get("elements", [])
                places = []
                for el in elements:
                    tags = el.get("tags", {})
                    name = tags.get("name:en") or tags.get("name")
                    if not name:
                        continue
                    places.append(
                        {
                            "osm_id": el["id"],
                            "name": name.strip(),
                            "place": tags.get("place", "village"),
                            "lat": float(el["lat"]),
                            "lon": float(el["lon"]),
                        }
                    )
                cache_path.write_text(
                    json.dumps(places, indent=2, ensure_ascii=False), encoding="utf-8"
                )
                print(f"  [osm saved] {len(places)} named places")
                return places
            except Exception as exc:
                last_err = exc
                print(f"  [osm warn] {endpoint} failed: {exc}")
                time.sleep(2)

    print(
        f"  [osm warn] All Overpass endpoints failed ({last_err}); continuing with empty village list."
    )
    return []


def snap_villages(
    raw_places: list[dict],
    utm_epsg: int,
    transform: rasterio.Affine,
    width: int,
    corridor_rows: np.ndarray,
    corridor_cols: np.ndarray,
    corridor_hands: np.ndarray,
    corridor_reaches: np.ndarray,
    stem_rows: np.ndarray,
    stem_cols: np.ndarray,
    snap_radius_m: float,
    valley_keep_radius_m: float = 2500.0,
) -> list[dict]:
    """Snap OSM settlements to nearest corridor cell within snap_radius_m.

    Keeps settlements within valley_keep_radius_m of the main stem; settlements
    further than snap_radius_m from the corridor get null cellIndex/reachId/hand.
    """
    if not raw_places or len(corridor_rows) == 0:
        return []

    to_utm = Transformer.from_crs("EPSG:4326", f"EPSG:{utm_epsg}", always_xy=True)

    # UTM centers of corridor cells and stem cells
    cx, cy = rasterio.transform.xy(
        transform, corridor_rows, corridor_cols, offset="center"
    )
    corr_pts = np.column_stack(
        [np.asarray(cx, dtype=np.float64), np.asarray(cy, dtype=np.float64)]
    )
    corr_tree = cKDTree(corr_pts)

    sx, sy = rasterio.transform.xy(transform, stem_rows, stem_cols, offset="center")
    stem_pts = np.column_stack(
        [np.asarray(sx, dtype=np.float64), np.asarray(sy, dtype=np.float64)]
    )
    stem_tree = cKDTree(stem_pts)

    seen_names: set[str] = set()
    villages: list[dict] = []

    for p in raw_places:
        vx, vy = to_utm.transform(p["lon"], p["lat"])
        stem_dist, _ = stem_tree.query([vx, vy])
        if stem_dist > valley_keep_radius_m:
            continue

        # Deduplicate identical place names within the same valley
        key = p["name"].lower()
        if key in seen_names:
            continue
        seen_names.add(key)

        corr_dist, idx = corr_tree.query([vx, vy])
        if corr_dist <= snap_radius_m:
            r = int(corridor_rows[idx])
            c = int(corridor_cols[idx])
            cell_index = r * width + c
            reach_id = int(corridor_reaches[idx])
            hand_m = round(float(corridor_hands[idx]), 2)
        else:
            cell_index = None
            reach_id = None
            hand_m = None

        villages.append(
            {
                "id": f"osm-{p['osm_id']}",
                "name": p["name"],
                "lon": round(p["lon"], 6),
                "lat": round(p["lat"], 6),
                "cellIndex": cell_index,
                "reachId": reach_id,
                "hand": hand_m,
            }
        )

    # Sort snapped villages upstream-to-downstream (by reachId), unsnapped at the end
    villages.sort(
        key=lambda v: (
            v["reachId"] is None,
            v["reachId"] if v["reachId"] is not None else 999999,
            v["name"],
        )
    )
    return villages


def make_hillshade_png(
    dem: np.ndarray,
    cell_m: float,
    out_path: Path,
    azimuth_deg: float = 315.0,
    altitude_deg: float = 42.0,
    z_factor: float = 1.15,
) -> None:
    """Generate a dark-mode topographic hillshade PNG aligned to the DEM grid."""
    dem_clean = np.where(np.isfinite(dem) & (dem > -1000.0), dem, np.nan)
    fill_val = float(np.nanmedian(dem_clean))
    dem_filled = np.where(np.isfinite(dem_clean), dem_clean, fill_val)

    dy, dx = np.gradient(dem_filled * z_factor, cell_m)
    slope = np.arctan(np.hypot(dx, dy))
    aspect = np.arctan2(-dx, dy)

    az = math.radians(azimuth_deg)
    alt = math.radians(altitude_deg)
    hs = np.sin(alt) * np.cos(slope) + np.cos(alt) * np.sin(slope) * np.cos(az - aspect)
    hs = np.clip(hs, 0.0, 1.0)

    # Blend subtle normalized elevation tint with hillshade for crisp mountain relief on dark UI
    p2, p98 = np.percentile(dem_filled, [2, 98])
    elev_norm = np.clip((dem_filled - p2) / max(1.0, p98 - p2), 0.0, 1.0)
    tone = np.clip(0.78 * hs + 0.22 * elev_norm, 0.0, 1.0)

    # Map [0, 1] into cool dark slate RGB so cyan/amber/red flood overlays stand out cleanly
    r = np.clip(14 + tone * 98, 0, 255).astype(np.uint8)
    g = np.clip(22 + tone * 114, 0, 255).astype(np.uint8)
    b = np.clip(36 + tone * 132, 0, 255).astype(np.uint8)
    rgb = np.stack([r, g, b], axis=-1)

    Image.fromarray(rgb, mode="RGB").save(out_path, format="PNG", optimize=True)


def write_corridor_bin_gz(
    out_path: Path,
    flat_idx: np.ndarray,
    hand_m: np.ndarray,
    reach_id: np.ndarray,
) -> None:
    """Write corridor.bin.gz: uint32 N, Uint32Array(N) idx, Uint16Array(N) hand_dm, Uint16Array(N) reach."""
    n = int(len(flat_idx))
    idx_u32 = np.asarray(flat_idx, dtype="<u4")
    hand_u16 = np.clip(np.rint(hand_m * 10.0), 0, 65535).astype("<u2")
    reach_u16 = np.clip(reach_id, 0, 65535).astype("<u2")

    with gzip.open(out_path, "wb", compresslevel=9) as gz:
        gz.write(struct.pack("<I", n))
        gz.write(idx_u32.tobytes())
        gz.write(hand_u16.tobytes())
        gz.write(reach_u16.tobytes())


def export_valley(
    valley: dict, defaults: dict, base_dir: Path, refresh_osm: bool = False
) -> None:
    vid = valley["id"]
    utm_epsg = int(valley["utm_epsg"])
    cell_m = float(defaults["cell_size_m"])

    work_dir = base_dir / "work" / vid
    out_dir = base_dir.parent / "web" / "public" / "data" / vid
    out_dir.mkdir(parents=True, exist_ok=True)

    print(f"\n=== Exporting {vid} -> {out_dir} ===")
    dem_path = work_dir / "dem_utm.tif"
    cond = np.load(work_dir / "conditioned.npz")
    rg = np.load(work_dir / "reach_grid.npz")
    cond_summary = json.loads(
        (work_dir / "condition_summary.json").read_text(encoding="utf-8")
    )
    reaches = json.loads((work_dir / "reaches.json").read_text(encoding="utf-8"))

    with rasterio.open(dem_path) as src:
        dem = src.read(1).astype(np.float32)
        transform = src.transform
        height, width = src.height, src.width

    # Exact outer raster corners in WGS84 [lon, lat]: TL, TR, BR, BL (matches MapLibre image/canvas quad)
    to_wgs = Transformer.from_crs(f"EPSG:{utm_epsg}", "EPSG:4326", always_xy=True)
    corner_px = [(0, 0), (width, 0), (width, height), (0, height)]
    corners_wgs: list[list[float]] = []
    for col, row in corner_px:
        x, y = transform * (col, row)
        lon, lat = to_wgs.transform(x, y)
        corners_wgs.append([round(lon, 6), round(lat, 6)])

    # Simplified main-stem polyline (every 4th cell + last cell) for clean river rendering in MapLibre
    stem_rows = cond["stem_rows"]
    stem_cols = cond["stem_cols"]
    sample_idx = np.unique(
        np.append(np.arange(0, len(stem_rows), 4), len(stem_rows) - 1)
    )
    sx, sy = rasterio.transform.xy(
        transform, stem_rows[sample_idx], stem_cols[sample_idx], offset="center"
    )
    slons, slats = to_wgs.transform(sx, sy)
    stem_line = [
        [round(float(lo), 6), round(float(la), 6)] for lo, la in zip(slons, slats)
    ]

    # Extract corridor arrays
    hand = cond["hand"]
    reach_grid = rg["reach_grid"]
    valid = cond["corridor_mask"] & (reach_grid >= 0) & np.isfinite(hand)
    c_rows, c_cols = np.nonzero(valid)
    c_flat = (c_rows.astype(np.uint64) * width + c_cols.astype(np.uint64)).astype(
        np.uint32
    )
    c_hand = hand[c_rows, c_cols]
    c_reach = reach_grid[c_rows, c_cols]

    # 1. corridor.bin.gz
    corridor_path = out_dir / "corridor.bin.gz"
    write_corridor_bin_gz(corridor_path, c_flat, c_hand, c_reach)

    # 2. hillshade.png
    hillshade_path = out_dir / "hillshade.png"
    make_hillshade_png(dem, cell_m, hillshade_path)

    # 3. villages.json
    raw_places = fetch_osm_villages(
        valley["bbox"], work_dir / "osm_villages.json", refresh=refresh_osm
    )
    villages = snap_villages(
        raw_places=raw_places,
        utm_epsg=utm_epsg,
        transform=transform,
        width=width,
        corridor_rows=c_rows,
        corridor_cols=c_cols,
        corridor_hands=c_hand,
        corridor_reaches=c_reach,
        stem_rows=stem_rows,
        stem_cols=stem_cols,
        snap_radius_m=float(defaults["village_snap_radius_m"]),
    )
    villages_path = out_dir / "villages.json"
    villages_path.write_text(
        json.dumps(villages, indent=2, ensure_ascii=False), encoding="utf-8"
    )

    # 4. reaches.json
    reaches_path = out_dir / "reaches.json"
    reaches_path.write_text(json.dumps(reaches), encoding="utf-8")

    # 5. meta.json
    meta = {
        "id": vid,
        "name": valley["name"],
        "region": valley.get("region", ""),
        "corners": corners_wgs,
        "cellSizeM": cell_m,
        "width": width,
        "height": height,
        "lake": {
            "name": valley["lake"]["name"],
            "lon": round(float(cond_summary["snap_lon"]), 6),
            "lat": round(float(cond_summary["snap_lat"]), 6),
        },
        "defaults": {
            "damType": valley["lake"].get("default_dam_type", "moraine"),
            "volumeM3": int(valley["lake"].get("default_volume_m3", 5_000_000)),
        },
        "stemLengthKm": round(float(cond_summary["stem_length_km"]), 2),
        "stemLine": stem_line,
    }
    meta_path = out_dir / "meta.json"
    meta_path.write_text(json.dumps(meta, indent=2), encoding="utf-8")

    # Print size & exposure summary
    snapped = sum(1 for v in villages if v["reachId"] is not None)
    files = [meta_path, reaches_path, corridor_path, hillshade_path, villages_path]
    total_kb = sum(f.stat().st_size for f in files) / 1024.0
    print(
        f"  [corridor] {len(c_flat):,} cells | {corridor_path.stat().st_size / 1024:.1f} KB gzipped"
    )
    print(
        f"  [reaches]  {len(reaches)} reaches | {reaches_path.stat().st_size / 1024:.1f} KB"
    )
    print(
        f"  [hillshade]{width}x{height} | {hillshade_path.stat().st_size / 1024:.1f} KB"
    )
    print(
        f"  [villages] {len(villages)} total ({snapped} snapped to corridor, {len(villages) - snapped} outside)"
    )
    print(f"  [TOTAL]    {total_kb:.1f} KB ({total_kb / 1024:.2f} MB) -> {out_dir}")


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Export valley static assets for web app."
    )
    parser.add_argument("--config", type=Path, default=Path("config/valleys.yaml"))
    parser.add_argument(
        "--valley", type=str, default=None, help="Single valley id to export"
    )
    parser.add_argument(
        "--refresh-osm", action="store_true", help="Ignore cached Overpass response"
    )
    args = parser.parse_args()

    base_dir = Path(__file__).resolve().parent
    cfg = load_config(
        base_dir / args.config if not args.config.is_absolute() else args.config
    )
    defaults = cfg["defaults"]
    valleys = cfg["valleys"]
    if args.valley:
        valleys = [v for v in valleys if v["id"] == args.valley]
        if not valleys:
            raise SystemExit(f"Valley '{args.valley}' not found in config.")

    for v in valleys:
        export_valley(v, defaults, base_dir, refresh_osm=args.refresh_osm)


if __name__ == "__main__":
    main()
