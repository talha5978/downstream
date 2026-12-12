interface MethodDrawerProps {
    open: boolean;
    onClose: () => void;
}

const VALIDATION_ROWS = [
    {
        id: "T1",
        check: "Mass conservation (S=0.005 / 0.05)",
        result: "0.000% / 0.070%",
        target: "< 2.0%",
    },
    {
        id: "T2",
        check: "Hayami diffusive-wave analytic @ 15 km",
        result: "t_p 1.33%, Q_p 0.08%",
        target: "< 5.0%",
    },
    {
        id: "T3",
        check: "DEM trapezoid cross-section A(h)",
        result: "1.33% @ 30 m (0.53% @ 15 m)",
        target: "< 2.0%",
    },
    {
        id: "T4",
        check: "Synthetic V-valley flow-path HAND",
        result: "0.00012 m (float32 ULP)",
        target: "< 1 mm",
    },
    {
        id: "T5",
        check: "Inverse Manning rating vs closed-form",
        result: "Pass (200–25,000 m³/s)",
        target: "< 1.0%",
    },
    {
        id: "T6",
        check: "Volume monotonicity (100 random seeds)",
        result: "0 regressions",
        target: "0 regressions",
    },
    {
        id: "T7",
        check: "Ensemble convergence (N=300 vs N=2000)",
        result: "0.34% diff (Nilt, Hunza)",
        target: "< 2.0%",
    },
    {
        id: "T8",
        check: "Seeded determinism (hassanabad-hunza)",
        result: "Bit-exact match",
        target: "Exact",
    },
];

export function MethodDrawer({ open, onClose }: MethodDrawerProps) {
    if (!open) return null;

    return (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs">
            <div className="flex h-full w-full max-w-xl flex-col border-l border-slate-700 bg-slate-950 text-slate-200 shadow-2xl">
                <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
                    <div>
                        <h2 className="text-base font-bold text-white">
                            Physics, Uncertainty &amp; Validation
                        </h2>
                        <p className="text-xs text-slate-400">
                            100% client-side hydrological routing from
                            Copernicus GLO-30 terrain
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="rounded-md border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
                    >
                        Close
                    </button>
                </div>

                <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4 text-xs leading-relaxed">
                    <section>
                        <h3 className="mb-1.5 text-sm font-semibold text-cyan-300">
                            1. Terrain Preprocessing (Offline Python)
                        </h3>
                        <p className="text-slate-300">
                            30 m Copernicus GLO-30 DEM tiles are reprojected to
                            UTM Zone 43N, hydrologically conditioned with D8
                            flow routing (pysheds), and used to compute
                            flow-path Height Above Nearest Drainage (HAND). The
                            main river stem is segmented into ~500 m reaches
                            with 2 km smoothed bed slopes and DEM-derived
                            stage–area–width rating curves A(h), B(h).
                        </p>
                    </section>

                    <section>
                        <h3 className="mb-1.5 text-sm font-semibold text-cyan-300">
                            2. Routing &amp; Monte Carlo Ensemble (In-Browser
                            Web Worker)
                        </h3>
                        <ul className="list-disc space-y-1 pl-4 text-slate-300">
                            <li>
                                <strong>Breach Hydrograph:</strong>{" "}
                                Volume-conserving triangular pulse scaled by
                                Evans (1986) for moraine dams or Walder &amp;
                                Costa (1996) for rapid ice-dam failures.
                            </li>
                            <li>
                                <strong>Hydraulic Routing:</strong>{" "}
                                Storage-consistent, mass-conservative
                                variable-parameter Muskingum–Cunge with
                                automatic spatial sub-reaching and temporal
                                sub-stepping for Courant stability.
                            </li>
                            <li>
                                <strong>Uncertainty Propagation:</strong> Seeded
                                antithetic Monte Carlo sampling over breach
                                volume (CV 25%), empirical Qp scatter,
                                triangular Manning roughness n, rise-time ratio,
                                and correlated DEM vertical elevation error σ.
                            </li>
                        </ul>
                    </section>

                    <section>
                        <h3 className="mb-2 text-sm font-semibold text-cyan-300">
                            3. Automated Verification Scorecard (T1–T8)
                        </h3>
                        <div className="overflow-hidden rounded-lg border border-slate-800">
                            <table className="w-full border-collapse text-left text-[11px]">
                                <thead className="bg-slate-900 text-slate-400">
                                    <tr>
                                        <th className="px-2.5 py-1.5">Test</th>
                                        <th className="px-2.5 py-1.5">
                                            Verification
                                        </th>
                                        <th className="px-2.5 py-1.5">
                                            Measured
                                        </th>
                                        <th className="px-2.5 py-1.5">
                                            Target
                                        </th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-800">
                                    {VALIDATION_ROWS.map((r) => (
                                        <tr key={r.id}>
                                            <td className="px-2.5 py-1.5 font-mono font-bold text-emerald-400">
                                                {r.id}
                                            </td>
                                            <td className="px-2.5 py-1.5 text-slate-300">
                                                {r.check}
                                            </td>
                                            <td className="px-2.5 py-1.5 font-mono text-cyan-200">
                                                {r.result}
                                            </td>
                                            <td className="px-2.5 py-1.5 font-mono text-slate-500">
                                                {r.target}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </section>

                    <section className="rounded-lg border border-amber-500/30 bg-amber-950/20 p-3">
                        <h3 className="mb-1 text-xs font-semibold text-amber-300">
                            Scope &amp; Physical Limitations
                        </h3>
                        <p className="text-[11px] text-amber-100/80">
                            This tool models hypothetical clear-water 1D
                            diffusive-wave GLOF scenarios for education and
                            preparedness planning. It does not simulate
                            hyperconcentrated debris-flow bulking, downstream
                            landslide damming, bridge logjams, or sub-30 m
                            channel bathymetry. Outputs are not real-time
                            forecasts or official evacuation orders.
                        </p>
                    </section>
                </div>
            </div>
        </div>
    );
}
