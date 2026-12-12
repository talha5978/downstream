#!/usr/bin/env python3
"""Segment main stem into reaches, smooth slopes, and derive A(h)/B(h) rating tables."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import yaml


def load_config(config_path: Path) -> dict:
    with config_path.open("r", encoding="utf-8") as f:
        return yaml.safe_load(f)


def build_rating_table(
    hand_values: np.ndarray,
    reach_length_m: float,
    cell_area_m2: float,
    h_grid: np.ndarray,
    min_width_m: float = 10.0,
) -> tuple[np.ndarray, np.ndarray]:
    """Compute cross-sectional area A(h) and smooth monotonic top width B(h).

    A(h) = (cell_area / L) * sum_{HAND < h} (h - HAND)
    B(h) = (cell_area / L) * count(HAND < h), lightly smoothed & monotonic for celerity stability.
    """
    vals = hand_values[np.isfinite(hand_values)]
    if vals.size == 0 or reach_length_m <= 0:
        area = min_width_m * h_grid
        width = np.full_like(h_grid, min_width_m, dtype=np.float64)
        return area, width

    vals_sorted = np.sort(vals.astype(np.float64))
    prefix_sum = np.concatenate(([0.0], np.cumsum(vals_sorted)))

    # Vectorized exact sum(max(0, h - HAND)) via searchsorted
    idx = np.searchsorted(vals_sorted, h_grid, side="left")
    count = idx.astype(np.float64)
    sum_hand = prefix_sum[idx]

    scale = cell_area_m2 / reach_length_m
    area = np.maximum(0.0, (count * h_grid - sum_hand) * scale)
    raw_width = count * scale

    # Ensure strictly positive minimum width for h > 0 so rating inversion/celerity never divides by zero
    width = np.maximum(raw_width, min_width_m)
    width[0] = max(raw_width[0], min_width_m)

    # Light 3-point binomial smoothing on interior B(h) to suppress 30 m DEM step noise,
    # while keeping B(h) monotonically non-decreasing.
    if width.size >= 3:
        smooth = width.copy()
        smooth[1:-1] = 0.25 * width[:-2] + 0.50 * width[1:-1] + 0.25 * width[2:]
        width = np.maximum.accumulate(smooth)

    # Guarantee A(h) stays strictly increasing for h > 0 (guards against empty low-stage slices)
    dh = float(h_grid[1] - h_grid[0]) if h_grid.size > 1 else 0.25
    for i in range(1, area.size):
        min_step = min_width_m * dh * 0.5
        if area[i] <= area[i - 1] + 1e-9:
            area[i] = area[i - 1] + min_step

    return area, width


def segment_stem(
    stem_dist_m: np.ndarray,
    reach_length_m: float,
) -> list[tuple[int, int]]:
    """Partition stem indices [0..M-1] into reaches of ~reach_length_m.

    Merges any short trailing stub (< 0.5 * reach_length_m) into the last reach.
    Returns list of (start_idx, end_idx_exclusive).
    """
    m = len(stem_dist_m)
    if m == 0:
        return []

    segments: list[tuple[int, int]] = []
    start = 0
    while start < m:
        target_d = stem_dist_m[start] + reach_length_m
        end = int(np.searchsorted(stem_dist_m, target_d, side="left"))
        end = max(end, start + 1)
        end = min(end, m)
        segments.append((start, end))
        start = end

    # Merge tiny trailing stub into preceding reach
    if len(segments) >= 2:
        s0, e0 = segments[-1]
        stub_len = stem_dist_m[e0 - 1] - stem_dist_m[s0]
        if stub_len < 0.5 * reach_length_m:
            prev_s, _ = segments[-2]
            segments[-2] = (prev_s, e0)
            segments.pop()

    return segments


def compute_smoothed_slopes(
    stem_dist_m: np.ndarray,
    stem_elev_m: np.ndarray,
    segments: list[tuple[int, int]],
    smooth_window_m: float,
    min_slope: float,
) -> tuple[np.ndarray, np.ndarray]:
    """Compute smoothed reach slope and representative bed elevation per reach."""
    # Enforce monotonically non-increasing bed elevation along downstream stem to remove DEM bumps
    mono_elev = np.minimum.accumulate(stem_elev_m.astype(np.float64))
    total_len = float(stem_dist_m[-1])
    half_w = 0.5 * smooth_window_m

    slopes = np.empty(len(segments), dtype=np.float64)
    bed_zs = np.empty(len(segments), dtype=np.float64)

    for i, (s, e) in enumerate(segments):
        d_start = float(stem_dist_m[s])
        d_end = float(stem_dist_m[e - 1])
        d_mid = 0.5 * (d_start + d_end)

        d_up = max(0.0, d_mid - half_w)
        d_dn = min(total_len, d_mid + half_w)
        span = max(1.0, d_dn - d_up)

        z_up = float(np.interp(d_up, stem_dist_m, mono_elev))
        z_dn = float(np.interp(d_dn, stem_dist_m, mono_elev))

        slopes[i] = max(min_slope, (z_up - z_dn) / span)
        bed_zs[i] = float(np.mean(mono_elev[s:e]))

    return slopes, bed_zs


def build_reaches(
    hand: np.ndarray,
    stem_idx_grid: np.ndarray,
    corridor_mask: np.ndarray,
    stem_dist_m: np.ndarray,
    stem_elev_m: np.ndarray,
    cell_m: float,
    reach_length_m: float,
    slope_smooth_window_m: float,
    min_slope: float,
    stage_step_m: float,
    stage_max_m: float,
) -> tuple[list[dict], np.ndarray]:
    """Build reach list (matching TypeScript Reach interface) and per-cell reach_id grid."""
    segments = segment_stem(stem_dist_m, reach_length_m)
    slopes, bed_zs = compute_smoothed_slopes(
        stem_dist_m, stem_elev_m, segments, slope_smooth_window_m, min_slope
    )

    # Map each stem index -> reach id
    stem_to_reach = np.full(len(stem_dist_m), -1, dtype=np.int32)
    for rid, (s, e) in enumerate(segments):
        stem_to_reach[s:e] = rid

    reach_grid = np.full(hand.shape, -1, dtype=np.int32)
    valid = corridor_mask & (stem_idx_grid >= 0) & (stem_idx_grid < len(stem_dist_m))
    reach_grid[valid] = stem_to_reach[stem_idx_grid[valid]]

    n_steps = int(round(stage_max_m / stage_step_m)) + 1
    h_grid = np.round(np.linspace(0.0, stage_max_m, n_steps), 4)
    cell_area_m2 = cell_m * cell_m

    # Pre-group corridor cell HAND values by reach_id in one pass
    corridor_rids = reach_grid[valid]
    corridor_hands = hand[valid]

    reaches: list[dict] = []
    for rid, (s, e) in enumerate(segments):
        d0 = float(stem_dist_m[s])
        # Use distance to start of next reach so sum(lengthM) == total stem length
        d1 = (
            float(stem_dist_m[segments[rid + 1][0]])
            if rid + 1 < len(segments)
            else float(stem_dist_m[e - 1])
        )
        seg_len = max(cell_m, d1 - d0)
        d_mid_km = 0.5 * (d0 + d1) / 1000.0

        r_hands = corridor_hands[corridor_rids == rid]
        area, top_width = build_rating_table(
            hand_values=r_hands,
            reach_length_m=seg_len,
            cell_area_m2=cell_area_m2,
            h_grid=h_grid,
            min_width_m=max(10.0, cell_m * 0.5),
        )

        reaches.append(
            {
                "id": rid,
                "distKm": round(d_mid_km, 4),
                "lengthM": round(seg_len, 2),
                "slope": round(float(slopes[rid]), 6),
                "bedZ": round(float(bed_zs[rid]), 2),
                "h": [round(float(x), 3) for x in h_grid],
                "area": [round(float(x), 2) for x in area],
                "topWidth": [round(float(x), 2) for x in top_width],
            }
        )

    return reaches, reach_grid


def run_valley(valley: dict, defaults: dict, base_dir: Path) -> None:
    vid = valley["id"]
    work_dir = base_dir / "work" / vid
    cond_path = work_dir / "conditioned.npz"
    if not cond_path.exists():
        raise FileNotFoundError(
            f"Missing {cond_path}. Run condition.py --valley {vid} first."
        )

    print(f"\n=== Building reaches & rating tables for {vid} ===")
    data = np.load(cond_path)
    reaches, reach_grid = build_reaches(
        hand=data["hand"],
        stem_idx_grid=data["stem_idx_grid"],
        corridor_mask=data["corridor_mask"],
        stem_dist_m=data["stem_dist_m"],
        stem_elev_m=data["stem_elev_m"],
        cell_m=float(defaults["cell_size_m"]),
        reach_length_m=float(defaults["reach_length_m"]),
        slope_smooth_window_m=float(defaults["slope_smooth_window_m"]),
        min_slope=float(defaults["min_slope"]),
        stage_step_m=float(defaults["stage_step_m"]),
        stage_max_m=float(defaults["stage_max_m"]),
    )

    (work_dir / "reaches.json").write_text(json.dumps(reaches), encoding="utf-8")
    np.savez_compressed(work_dir / "reach_grid.npz", reach_grid=reach_grid)

    slopes = [r["slope"] for r in reaches]
    widths_10m = [r["topWidth"][min(40, len(r["topWidth"]) - 1)] for r in reaches]
    print(
        f"  [reaches] count={len(reaches)} | total_len={sum(r['lengthM'] for r in reaches)/1000:.2f} km | "
        f"slope={min(slopes):.4f}..{max(slopes):.4f} (median {np.median(slopes):.4f}) | "
        f"median B(10m)={np.median(widths_10m):.0f} m"
    )


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Build reaches and DEM-derived rating tables."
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
        run_valley(v, defaults, base_dir)


if __name__ == "__main__":
    main()
