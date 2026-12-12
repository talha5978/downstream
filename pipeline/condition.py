#!/usr/bin/env python3
"""Condition DEM, trace main stem, compute flow-path HAND and corridor mask."""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import numpy as np
from pyproj import Transformer
from pysheds.grid import Grid
import rasterio
from scipy.ndimage import distance_transform_edt
import yaml

# ESRI D8 encoding used by pysheds by default:
# 64=N, 128=NE, 1=E, 2=SE, 4=S, 8=SW, 16=W, 32=NW
DIRMAP = (64, 128, 1, 2, 4, 8, 16, 32)
D8_OFFSETS: dict[int, tuple[int, int]] = {
    64: (-1, 0),
    128: (-1, 1),
    1: (0, 1),
    2: (1, 1),
    4: (1, 0),
    8: (1, -1),
    16: (0, -1),
    32: (-1, -1),
}


def load_config(config_path: Path) -> dict:
    with config_path.open("r", encoding="utf-8") as f:
        return yaml.safe_load(f)


def snap_outlet(
    acc: np.ndarray,
    row0: int,
    col0: int,
    radius_px: int,
) -> tuple[int, int, float]:
    """Snap (row0, col0) to the highest-accumulation cell within radius_px."""
    h, w = acc.shape
    r_min = max(0, row0 - radius_px)
    r_max = min(h, row0 + radius_px + 1)
    c_min = max(0, col0 - radius_px)
    c_max = min(w, col0 + radius_px + 1)

    rr, cc = np.ogrid[r_min:r_max, c_min:c_max]
    circle = (rr - row0) ** 2 + (cc - col0) ** 2 <= radius_px**2

    window = np.where(circle, acc[r_min:r_max, c_min:c_max], -1.0)
    flat_idx = int(np.argmax(window))
    dr, dc = divmod(flat_idx, window.shape[1])
    best_r, best_c = r_min + dr, c_min + dc
    offset_px = math.hypot(best_r - row0, best_c - col0)
    return best_r, best_c, offset_px


def trace_main_stem(
    fdir: np.ndarray,
    dem: np.ndarray,
    acc: np.ndarray,
    start_row: int,
    start_col: int,
    cell_m: float,
    max_length_m: float,
) -> dict[str, np.ndarray]:
    """Follow D8 flow directions downstream from (start_row, start_col)."""
    h, w = fdir.shape
    rows = [start_row]
    cols = [start_col]
    dists = [0.0]
    visited = {(start_row, start_col)}

    r, c = start_row, start_col
    dist = 0.0
    while dist < max_length_m:
        code = int(fdir[r, c])
        step = D8_OFFSETS.get(code)
        if step is None:
            break
        nr, nc = r + step[0], c + step[1]
        if not (0 <= nr < h and 0 <= nc < w):
            break
        if (nr, nc) in visited:
            break
        step_m = cell_m * (math.sqrt(2.0) if (step[0] != 0 and step[1] != 0) else 1.0)
        dist += step_m
        rows.append(nr)
        cols.append(nc)
        dists.append(dist)
        visited.add((nr, nc))
        r, c = nr, nc

    rows_arr = np.asarray(rows, dtype=np.int32)
    cols_arr = np.asarray(cols, dtype=np.int32)
    return {
        "rows": rows_arr,
        "cols": cols_arr,
        "dist_m": np.asarray(dists, dtype=np.float64),
        "elev_m": dem[rows_arr, cols_arr].astype(np.float64),
        "acc": acc[rows_arr, cols_arr].astype(np.float64),
    }


def compute_flowpath_hand(
    dem: np.ndarray,
    fdir: np.ndarray,
    stem_rows: np.ndarray,
    stem_cols: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    """Exact flow-path HAND via vectorized pointer-jumping on the D8 graph.

    Returns:
      hand: float32 (H, W), NaN for cells that never drain to the traced stem.
      stem_idx_grid: int32 (H, W), index into stem arrays [0..M-1] or -1.
    """
    h, w = dem.shape
    n = h * w

    stem_flat = stem_rows * w + stem_cols
    is_stem = np.zeros(n, dtype=bool)
    is_stem[stem_flat] = True

    stem_id_by_flat = np.full(n, -1, dtype=np.int32)
    stem_id_by_flat[stem_flat] = np.arange(len(stem_flat), dtype=np.int32)

    # Build flat downstream pointer array: stem/invalid cells point to themselves
    rr, cc = np.indices((h, w), dtype=np.int32)
    nxt = (rr * w + cc).ravel()
    fdir_flat = fdir.ravel()

    dr_lut = np.zeros(129, dtype=np.int32)
    dc_lut = np.zeros(129, dtype=np.int32)
    valid_code = np.zeros(129, dtype=bool)
    for code, (dr, dc) in D8_OFFSETS.items():
        dr_lut[code] = dr
        dc_lut[code] = dc
        valid_code[code] = True

    in_range = (fdir_flat >= 0) & (fdir_flat <= 128)
    safe_code = np.where(in_range, fdir_flat, 0)
    has_dir = in_range & valid_code[safe_code] & (~is_stem)

    nr = rr.ravel() + np.where(has_dir, dr_lut[safe_code], 0)
    nc = cc.ravel() + np.where(has_dir, dc_lut[safe_code], 0)
    in_bounds = has_dir & (nr >= 0) & (nr < h) & (nc >= 0) & (nc < w)
    nxt = np.where(in_bounds, nr * w + nc, nxt)

    # Pointer jumping: 2^16 = 65,536 steps covers any valley raster in ~16 passes
    p = nxt
    for _ in range(16):
        p_next = p[p]
        if np.array_equal(p_next, p):
            break
        p = p_next

    reaches_stem = is_stem[p]
    dem_flat = dem.ravel().astype(np.float32)

    hand_flat = np.full(n, np.nan, dtype=np.float32)
    hand_flat[reaches_stem] = np.maximum(
        0.0, dem_flat[reaches_stem] - dem_flat[p[reaches_stem]]
    )

    stem_idx_flat = np.where(reaches_stem, stem_id_by_flat[p], -1).astype(np.int32)
    return hand_flat.reshape(h, w), stem_idx_flat.reshape(h, w)


def compute_euclidean_hand(
    dem: np.ndarray,
    stem_rows: np.ndarray,
    stem_cols: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    """Fallback Euclidean HAND relative to the nearest stem cell."""
    h, w = dem.shape
    not_stem = np.ones((h, w), dtype=bool)
    not_stem[stem_rows, stem_cols] = False

    stem_id_map = np.full((h, w), -1, dtype=np.int32)
    stem_id_map[stem_rows, stem_cols] = np.arange(len(stem_rows), dtype=np.int32)

    _, nearest_idx = distance_transform_edt(not_stem, return_indices=True)
    nr, nc = nearest_idx[0], nearest_idx[1]
    hand = np.maximum(0.0, dem - dem[nr, nc]).astype(np.float32)
    stem_idx_grid = stem_id_map[nr, nc]
    return hand, stem_idx_grid


def condition_dem_arrays(
    dem_path: Path,
    lake_lon: float,
    lake_lat: float,
    utm_epsg: int,
    cell_m: float,
    snap_radius_m: float,
    stem_length_km: float,
    max_hand_m: float,
    max_dist_m: float,
    hand_method: str = "flowpath",
) -> dict:
    """Full conditioning workflow returning arrays and diagnostics."""
    with rasterio.open(dem_path) as src:
        raw_dem = src.read(1).astype(np.float32)
        transform = src.transform
        nodata = src.nodata

    grid = Grid.from_raster(str(dem_path))
    dem_r = grid.read_raster(str(dem_path))

    print("  [pysheds] fill_pits -> fill_depressions -> resolve_flats")
    pit_filled = grid.fill_pits(dem_r)
    flooded = grid.fill_depressions(pit_filled)
    inflated = grid.resolve_flats(flooded)

    print("  [pysheds] D8 flowdir & accumulation")
    fdir_r = grid.flowdir(inflated, dirmap=DIRMAP)
    acc_r = grid.accumulation(fdir_r, dirmap=DIRMAP)
    fdir = np.asarray(fdir_r, dtype=np.int32)
    acc = np.asarray(acc_r, dtype=np.float64)

    # Convert lake outlet lon/lat -> UTM -> (row, col)
    to_utm = Transformer.from_crs("EPSG:4326", f"EPSG:{utm_epsg}", always_xy=True)
    lake_x, lake_y = to_utm.transform(lake_lon, lake_lat)
    col_f, row_f = ~transform * (lake_x, lake_y)
    row0, col0 = int(round(row_f)), int(round(col_f))
    if not (0 <= row0 < raw_dem.shape[0] and 0 <= col0 < raw_dem.shape[1]):
        raise ValueError(
            f"Lake outlet ({lake_lat}, {lake_lon}) falls outside DEM raster."
        )

    radius_px = max(1, int(round(snap_radius_m / cell_m)))
    r_snap, c_snap, offset_px = snap_outlet(acc, row0, col0, radius_px)
    print(
        f"  [snap] ({row0},{col0}) -> ({r_snap},{c_snap}) | "
        f"offset={offset_px * cell_m:.0f} m | acc={acc[r_snap, c_snap]:.0f} cells"
    )

    stem = trace_main_stem(
        fdir=fdir,
        dem=raw_dem,
        acc=acc,
        start_row=r_snap,
        start_col=c_snap,
        cell_m=cell_m,
        max_length_m=stem_length_km * 1000.0,
    )
    traced_km = float(stem["dist_m"][-1] / 1000.0)
    print(
        f"  [stem] {len(stem['rows'])} cells | length={traced_km:.2f} km | "
        f"elev={stem['elev_m'][0]:.0f} m -> {stem['elev_m'][-1]:.0f} m"
    )

    # Distance to stem (for corridor mask)
    not_stem = np.ones(raw_dem.shape, dtype=bool)
    not_stem[stem["rows"], stem["cols"]] = False
    dist_to_stem_m = distance_transform_edt(not_stem) * cell_m

    if hand_method == "flowpath":
        hand, stem_idx_grid = compute_flowpath_hand(
            raw_dem, fdir, stem["rows"], stem["cols"]
        )
    elif hand_method == "euclidean":
        hand, stem_idx_grid = compute_euclidean_hand(
            raw_dem, stem["rows"], stem["cols"]
        )
    else:
        raise ValueError(f"Unknown hand_method: {hand_method}")

    valid_dem = (raw_dem != nodata) if nodata is not None else np.isfinite(raw_dem)
    corridor_mask = (
        valid_dem
        & np.isfinite(hand)
        & (hand < max_hand_m)
        & (dist_to_stem_m <= max_dist_m)
        & (stem_idx_grid >= 0)
    )
    print(
        f"  [corridor] method={hand_method} | cells={int(corridor_mask.sum()):,} "
        f"({100.0 * corridor_mask.mean():.1f}% of raster)"
    )

    # Compute snapped outlet lon/lat for metadata
    to_wgs = Transformer.from_crs(f"EPSG:{utm_epsg}", "EPSG:4326", always_xy=True)
    snap_x, snap_y = transform * (c_snap + 0.5, r_snap + 0.5)
    snap_lon, snap_lat = to_wgs.transform(snap_x, snap_y)

    return {
        "raw_dem": raw_dem,
        "fdir": fdir,
        "acc": acc,
        "hand": hand,
        "stem_idx_grid": stem_idx_grid,
        "corridor_mask": corridor_mask,
        "stem": stem,
        "snap_lon": snap_lon,
        "snap_lat": snap_lat,
        "snap_offset_m": offset_px * cell_m,
        "hand_method": hand_method,
    }


def run_valley(valley: dict, defaults: dict, base_dir: Path, hand_method: str) -> None:
    vid = valley["id"]
    work_dir = base_dir / "work" / vid
    dem_path = work_dir / "dem_utm.tif"
    if not dem_path.exists():
        raise FileNotFoundError(
            f"Missing {dem_path}. Run fetch_dem.py --valley {vid} first."
        )

    print(f"\n=== Conditioning {vid} ===")
    res = condition_dem_arrays(
        dem_path=dem_path,
        lake_lon=float(valley["lake"]["lon"]),
        lake_lat=float(valley["lake"]["lat"]),
        utm_epsg=int(valley["utm_epsg"]),
        cell_m=float(defaults["cell_size_m"]),
        snap_radius_m=float(defaults["snap_radius_m"]),
        stem_length_km=float(valley["stem_length_km"]),
        max_hand_m=float(defaults["corridor_max_hand_m"]),
        max_dist_m=float(defaults["corridor_max_dist_m"]),
        hand_method=hand_method,
    )

    # Save compact binary artifacts for reaches.py & export.py
    np.savez_compressed(
        work_dir / "conditioned.npz",
        hand=res["hand"],
        stem_idx_grid=res["stem_idx_grid"],
        corridor_mask=res["corridor_mask"],
        stem_rows=res["stem"]["rows"],
        stem_cols=res["stem"]["cols"],
        stem_dist_m=res["stem"]["dist_m"],
        stem_elev_m=res["stem"]["elev_m"],
        stem_acc=res["stem"]["acc"],
    )
    summary = {
        "valley_id": vid,
        "hand_method": res["hand_method"],
        "snap_lon": res["snap_lon"],
        "snap_lat": res["snap_lat"],
        "snap_offset_m": round(res["snap_offset_m"], 1),
        "stem_cells": int(len(res["stem"]["rows"])),
        "stem_length_km": round(float(res["stem"]["dist_m"][-1] / 1000.0), 3),
        "start_elev_m": round(float(res["stem"]["elev_m"][0]), 1),
        "end_elev_m": round(float(res["stem"]["elev_m"][-1]), 1),
        "corridor_cells": int(res["corridor_mask"].sum()),
    }
    (work_dir / "condition_summary.json").write_text(
        json.dumps(summary, indent=2), encoding="utf-8"
    )
    print(f"  [saved] {work_dir / 'conditioned.npz'}")


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Condition DEM and compute HAND corridor."
    )
    parser.add_argument("--config", type=Path, default=Path("config/valleys.yaml"))
    parser.add_argument(
        "--valley", type=str, default=None, help="Single valley id to process"
    )
    parser.add_argument(
        "--hand-method",
        choices=["flowpath", "euclidean"],
        default="flowpath",
        help="HAND computation method (default: flowpath)",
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
        run_valley(v, defaults, base_dir, args.hand_method)


if __name__ == "__main__":
    main()
