"""Validation tests T3 & T4 on synthetic terrain."""

from __future__ import annotations

from pathlib import Path
import sys

import numpy as np

# Allow importing pipeline modules directly
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from condition import compute_flowpath_hand
from reaches import build_rating_table


def test_t4_synthetic_v_valley_hand_matches_analytic() -> None:
    """T4: Flow-path HAND on a synthetic V-shaped valley matches analytic to float32 precision."""
    ny, nx = 61, 80
    cell_m = 30.0
    r0 = ny // 2
    bed_slope = 0.01  # Downstream slope along +x (columns)
    side_slope = 0.25  # Lateral V-wall slope

    rows = np.arange(ny, dtype=np.float64)[:, None]
    cols = np.arange(nx, dtype=np.float64)[None, :]
    z_bed = 2000.0 - bed_slope * cols * cell_m
    dist_y = np.abs(rows - r0) * cell_m
    dem = (z_bed + side_slope * dist_y).astype(np.float32)

    # Exact D8 directions: north flows south (4), south flows north (64), stem flows east (1)
    fdir = np.full((ny, nx), 1, dtype=np.int32)
    fdir[:r0, :] = 4
    fdir[r0 + 1 :, :] = 64

    stem_rows = np.full(nx, r0, dtype=np.int32)
    stem_cols = np.arange(nx, dtype=np.int32)

    hand, stem_idx = compute_flowpath_hand(dem, fdir, stem_rows, stem_cols)
    analytic_hand = side_slope * dist_y

    max_err = float(np.max(np.abs(hand - analytic_hand)))
    assert np.all(stem_idx == cols.astype(np.int32))
    # float32 ULP at ~2000 m is ~2.44e-4 m; 1 mm tolerance is exact to single-precision noise
    assert max_err < 1e-3, f"Expected V-valley HAND within 1 mm, got {max_err:.6f} m"


def _trapezoid_max_rel_error(
    cell_m: float, b0: float = 150.0, z_side: float = 10.0
) -> tuple[float, np.ndarray, np.ndarray]:
    """Build a synthetic trapezoidal valley at resolution cell_m and return max relative error in A(h)."""
    reach_len_m = 600.0
    reach_cells_x = int(round(reach_len_m / cell_m))
    half_width_m = 600.0
    half_ny = int(round(half_width_m / cell_m))
    ny = 2 * half_ny + 1

    y = np.abs(np.arange(ny) - half_ny) * cell_m
    hand_1d = np.maximum(0.0, (y - 0.5 * b0) / z_side)
    hand_2d = np.broadcast_to(hand_1d[:, None], (ny, reach_cells_x))

    h_grid = np.round(np.linspace(0.0, 40.0, 161), 4)
    area, top_width = build_rating_table(
        hand_values=hand_2d.ravel(),
        reach_length_m=reach_len_m,
        cell_area_m2=cell_m * cell_m,
        h_grid=h_grid,
        min_width_m=15.0,
    )

    mask = (h_grid >= 5.0) & (h_grid <= 30.0)
    h_chk = h_grid[mask]
    analytic_area = b0 * h_chk + z_side * (h_chk**2)
    max_rel_err = float(np.max(np.abs(area[mask] - analytic_area) / analytic_area))
    return max_rel_err, area, top_width


def test_t3_synthetic_trapezoid_valley_area_matches_analytic() -> None:
    """T3: DEM-derived cross-sectional area A(h) matches analytic within 2% and converges O(dx^2)."""
    err_30m, area_30m, width_30m = _trapezoid_max_rel_error(cell_m=30.0)
    err_15m, _, _ = _trapezoid_max_rel_error(cell_m=15.0)

    assert (
        err_30m < 0.02
    ), f"T3 failed at 30 m: max relative area error {100*err_30m:.2f}% >= 2%"
    assert (
        err_15m < err_30m * 0.5
    ), f"Expected grid refinement convergence: err_30m={err_30m:.4f}, err_15m={err_15m:.4f}"
    assert np.all(np.diff(area_30m) > 0)
    assert np.all(np.diff(width_30m) >= 0)
