#!/usr/bin/env python3
"""Fetch Copernicus GLO-30 DEM tiles, merge, and reproject to local UTM."""

from __future__ import annotations

import argparse
import math
from pathlib import Path

import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.merge import merge
from rasterio.transform import from_origin
from rasterio.warp import Resampling, reproject
import requests
import yaml

BUCKET_URL = "https://copernicus-dem-30m.s3.amazonaws.com"
NODATA_VAL = -9999.0


def load_config(config_path: Path) -> dict:
    with config_path.open("r", encoding="utf-8") as f:
        return yaml.safe_load(f)


def tile_name(lat: int, lon: int) -> str:
    ns = "N" if lat >= 0 else "S"
    ew = "E" if lon >= 0 else "W"
    return f"Copernicus_DSM_COG_10_{ns}{abs(lat):02d}_00_{ew}{abs(lon):03d}_00_DEM"


def required_tiles(bbox: list[float], pad_deg: float = 0.02) -> list[str]:
    min_lon, min_lat, max_lon, max_lat = bbox
    lat_start = math.floor(min_lat - pad_deg)
    lat_end = math.floor(max_lat + pad_deg)
    lon_start = math.floor(min_lon - pad_deg)
    lon_end = math.floor(max_lon + pad_deg)
    tiles = []
    for lat in range(lat_start, lat_end + 1):
        for lon in range(lon_start, lon_end + 1):
            tiles.append(tile_name(lat, lon))
    return tiles


def download_tile(name: str, cache_dir: Path) -> Path:
    cache_dir.mkdir(parents=True, exist_ok=True)
    out_path = cache_dir / f"{name}.tif"
    if out_path.exists() and out_path.stat().st_size > 0:
        print(f"  [cache] {out_path.name}")
        return out_path

    url = f"{BUCKET_URL}/{name}/{name}.tif"
    print(f"  [download] {url}")
    with requests.get(url, stream=True, timeout=60) as resp:
        resp.raise_for_status()
        tmp_path = out_path.with_suffix(".tif.part")
        with tmp_path.open("wb") as f:
            for chunk in resp.iter_content(chunk_size=1024 * 256):
                if chunk:
                    f.write(chunk)
        tmp_path.replace(out_path)
    return out_path


def build_valley_dem(valley: dict, defaults: dict, base_dir: Path) -> Path:
    vid = valley["id"]
    bbox = valley["bbox"]  # [min_lon, min_lat, max_lon, max_lat]
    utm_epsg = int(valley["utm_epsg"])
    cell_m = float(defaults["cell_size_m"])

    print(f"\n=== Fetching DEM for {vid} (EPSG:{utm_epsg}, {cell_m:.0f} m) ===")
    cache_dir = base_dir / "data" / "raw_tiles"
    work_dir = base_dir / "work" / vid
    work_dir.mkdir(parents=True, exist_ok=True)

    tile_paths = [download_tile(t, cache_dir) for t in required_tiles(bbox)]

    # Merge WGS84 source tiles clipped to a padded geographic window
    pad = 0.03
    bounds_wgs84 = (bbox[0] - pad, bbox[1] - pad, bbox[2] + pad, bbox[3] + pad)
    srcs = [rasterio.open(p) for p in tile_paths]
    try:
        mosaic, mosaic_transform = merge(srcs, bounds=bounds_wgs84, nodata=NODATA_VAL)
        src_crs = srcs[0].crs
    finally:
        for s in srcs:
            s.close()

    # Compute exact UTM bounding box snapped to cell_m multiples
    to_utm = Transformer.from_crs("EPSG:4326", f"EPSG:{utm_epsg}", always_xy=True)
    corners_lonlat = [
        (bbox[0], bbox[1]),
        (bbox[2], bbox[1]),
        (bbox[2], bbox[3]),
        (bbox[0], bbox[3]),
    ]
    xs, ys = zip(*(to_utm.transform(lon, lat) for lon, lat in corners_lonlat))
    min_x = math.floor(min(xs) / cell_m) * cell_m
    max_x = math.ceil(max(xs) / cell_m) * cell_m
    min_y = math.floor(min(ys) / cell_m) * cell_m
    max_y = math.ceil(max(ys) / cell_m) * cell_m

    width = int(round((max_x - min_x) / cell_m))
    height = int(round((max_y - min_y) / cell_m))
    dst_transform = from_origin(min_x, max_y, cell_m, cell_m)

    dst_arr = np.full((height, width), NODATA_VAL, dtype=np.float32)
    reproject(
        source=mosaic[0].astype(np.float32),
        destination=dst_arr,
        src_transform=mosaic_transform,
        src_crs=src_crs,
        src_nodata=NODATA_VAL,
        dst_transform=dst_transform,
        dst_crs=f"EPSG:{utm_epsg}",
        dst_nodata=NODATA_VAL,
        resampling=Resampling.bilinear,
    )

    out_tif = work_dir / "dem_utm.tif"
    profile = {
        "driver": "GTiff",
        "height": height,
        "width": width,
        "count": 1,
        "dtype": "float32",
        "crs": f"EPSG:{utm_epsg}",
        "transform": dst_transform,
        "nodata": NODATA_VAL,
        "compress": "deflate",
        "predictor": 3,
    }
    with rasterio.open(out_tif, "w", **profile) as dst:
        dst.write(dst_arr, 1)

    valid = dst_arr[dst_arr != NODATA_VAL]
    print(
        f"  [saved] {out_tif} | shape={height}x{width} | "
        f"elev={valid.min():.1f}..{valid.max():.1f} m | "
        f"nodata={np.sum(dst_arr == NODATA_VAL)}"
    )
    return out_tif


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Download and reproject Copernicus GLO-30 DEM."
    )
    parser.add_argument("--config", type=Path, default=Path("config/valleys.yaml"))
    parser.add_argument(
        "--valley", type=str, default=None, help="Single valley id to process"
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
        build_valley_dem(v, defaults, base_dir)


if __name__ == "__main__":
    main()
