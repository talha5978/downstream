# DOWNSTREAM — Probabilistic Glacial Lake Outburst Flood (GLOF) Simulator

> **Disclaimer:** *Downstream is a hypothetical GLOF scenario simulator built for education, disaster preparedness planning, and open hydrological modeling. It is **not** a real-time monitoring system, operational forecast, or official evacuation warning.*

---

## Table of Contents

1. [The Problem Solved](#1-the-problem-solved)
2. [How It Is Solved (System Architecture)](#2-how-it-is-solved-system-architecture)
3. [Target Valleys](#3-target-valleys)
4. [Scientific & Mathematical Methodology](#4-scientific--mathematical-methodology)
5. [Complete Glossary of Terminologies](#5-complete-glossary-of-terminologies)
6. [Repository Structure](#6-repository-structure)
7. [One-Command Copy-Paste Quickstart (A–Z Setup)](#7-one-command-copy-paste-quickstart-a-z-setup)
8. [Running the Offline Python Terrain Pipeline](#8-running-the-offline-python-terrain-pipeline)
9. [Running, Testing & Building the Web Application](#9-running-testing--building-the-web-application)
10. [Verification & Validation Scorecard (T1–T8)](#10-verification--validation-scorecard-t1-t8)
11. [Scope, Assumptions & Physical Limitations](#11-scope-assumptions--physical-limitations)

---

## 1. The Problem Solved

Northern Pakistan (Gilgit-Baltistan and Khyber Pakhtunkhwa) contains more than **3,044 glacial lakes**, of which over **30 are classified as potentially dangerous** for Glacial Lake Outburst Floods (GLOFs). Rapid warming in the Karakoram and Hindu Kush accelerates glacier melt and destabilizes ice-dammed and moraine-dammed lakes—exemplified by recurring surges and breaches from **Shisper Glacier** (Hassanabad, Hunza), **Passu Glacier** (Gojal), and **Bad Swat / Karambar** (Ishkoman).

Existing flood modeling tools suffer from three critical bottlenecks for rapid community planning and education:

1. **Heavy Server & Compute Requirements:** Traditional 2D shallow-water hydrodynamic models (e.g., HEC-RAS 2D, BASEMENT, Delft3D) require specialized desktop licenses, high-resolution commercial terrain, and hours of CPU/GPU compute per single run.
2. **Deterministic False Precision:** Single-run simulations hide massive physical uncertainty in breach volume ($V$), breach hydrograph shape, channel boulder roughness (Manning's $n$), and 30 m satellite elevation error ($\sigma$).
3. **Conflation of Riverfront Surge vs. Village Terrace Inundation:** In steep Karakoram gorges, river channels sit tens of meters below alluvial terraces where historic village centers are built, while bridges, Karakoram Highway (KKH) segments, agricultural fields, and micro-hydro intakes sit directly along the riverfront.

**Downstream** solves all three problems by splitting the workload into:
- An **offline Python terrain-conditioning pipeline** that compresses 30 m Copernicus GLO-30 Digital Elevation Models (DEMs) into lightweight static valley bundles (`< 1 MB` per valley).
- A **100% client-side TypeScript hydrological engine running in a Web Worker** that executes a **300-member Monte Carlo ensemble** in seconds directly inside any modern browser—with zero backend servers, zero API keys, and full probabilistic uncertainty bands ($p_{10}, p_{50}, p_{90}$).

---

## 2. How It Is Solved (System Architecture)

```
┌────────────────────────────────────────────────────────────────────────────┐
│                   OFFLINE PYTHON PIPELINE (Run Once per Valley)            │
│                                                                            │
│  Copernicus GLO-30 DEM (30m) ──► UTM Reprojection ──► D8 Conditioning      │
│  OpenStreetMap Settlements   ──► Flow-Path HAND   ──► 500m Reach Extraction│
│                                                                            │
│  Outputs static bundle in web/public/data/<valley-id>/:                    │
│   • meta.json       • reaches.json      • villages.json                    │
│   • hillshade.png   • corridor.bin.gz (packed uint32/uint16 binary)        │
└─────────────────────────────────────┬──────────────────────────────────────┘
                                      │ Static HTTP Fetch (Zero Backend)
                                      ▼
┌────────────────────────────────────────────────────────────────────────────┐
│                IN-BROWSER CLIENT APPLICATION (React + MapLibre)            │
│                                                                            │
│  Main Thread (UI)                          Web Worker (sim.worker.ts)      │
│  ────────────────                          ──────────────────────────      │
│  • ControlSidebar (V, dam, n, σ, seed) ──► • Seeded Mulberry32 PRNG        │
│  • ValleyMap (MapLibre GL JS v6)       ◄── • Antithetic Variate Sampling   │
│  • FloodCanvas (60fps ImageData)           • Storage-Consistent Muskingum– │
│  • VillageTable + Stage-vs-HAND Chart        Cunge 1D Diffusive Routing    │
│  • Shareable URLs + CSV Export             • Per-Cell & Village Percentiles│
└────────────────────────────────────────────────────────────────────────────┘
```

### Key Architectural Decisions

- **Unit-Roughness Rating Tables ($n = 1$):** Reach cross-sectional geometry $A(h)$ and wetted perimeter $P(h)$ depend only on terrain. By precomputing $Q_1(h) = A \cdot R^{2/3} \cdot \sqrt{S}$ once per reach and scaling by $1/n$ at runtime, each Monte Carlo member avoids redundant geometry calculations and heap allocations.
- **Zero-Copy Web Worker Transferables:** Large output buffers (`cellFloodProb`, `repStages`, `outletHydrograph`, `medianPeakStages`) are transferred from `sim.worker.ts` back to the UI thread using `Transferable` `ArrayBuffer` ownership transfer.
- **Direct `ImageData` Canvas Rendering:** Rather than pushing tens of thousands of GeoJSON polygons to MapLibre, corridor flood probabilities and time-stepped wave depths are rasterized directly into an offscreen HTML5 `<canvas>` (`< 2 ms` per frame) and draped over the terrain hillshade via a MapLibre `CanvasSource`.

---

## 3. Target Valleys

Three real-world GLOF-prone valleys in Gilgit-Baltistan are bundled out of the box, demonstrating diverse basin geometries, breach mechanisms, and travel times:

| Valley ID | Valley & Glacier Source | District | Stem Length | Default Breach | Real-World Context |
| :--- | :--- | :--- | :---: | :---: | :--- |
| `hassanabad-hunza` | **Hassanabad – Hunza**<br>*(Shisper Glacier)* | Hunza | 65.0 km | Ice-dammed<br>($6.0\text{ M m}^3$) | Site of repeated Shisper ice-dam outbursts (2019–2022) that damaged the KKH Hassanabad bridge and riverfront infrastructure. |
| `passu-gojal` | **Passu – Gojal**<br>*(Passu Glacier)* | Upper Hunza | 24.0 km | Moraine-dammed<br>($4.5\text{ M m}^3$) | Short, high-gradient runout into the Upper Hunza / Gojal corridor with rapid arrival times and lower riverfront terraces. |
| `deran-ishkoman` | **Deran – Ishkoman**<br>*(Bad Swat / Karambar)* | Ghizer | 55.0 km | Moraine-dammed<br>($5.0\text{ M m}^3$) | Separate river basin in Ghizer District with documented destructive outburst floods affecting valley-floor settlements. |

> **Adding More Valleys:** Because the Python pipeline and TypeScript engine are completely valley-agnostic, any new glacial lake basin can be added by defining its bounding box and lake coordinates in the Python config and running the preprocessing script to emit a new `public/data/<valley-id>/` folder.

---

## 4. Scientific & Mathematical Methodology

### 4.1 Breach Outflow Hydrograph

A volume-conserving triangular breach hydrograph is generated at the glacial lake outlet with total excess volume $V$ ($\text{m}^3$) above constant river baseflow $Q_{\text{base}}$:

- **Median Peak Discharge ($Q_p$):**
  - **Moraine-dammed breach** (Evans, 1986):
    $$Q_p = 0.72 \, V^{0.53}$$
  - **Ice-dammed non-tunnel breach** (Walder & Costa, 1996):
    $$Q_p = 1100 \left(\frac{V}{10^6}\right)^{0.44}$$
- **Breach Duration ($T$) and Time-to-Peak ($t_p$):**
  $$T = \frac{2V}{Q_p}, \qquad t_p = r_f \, T$$
  where $r_f \in [0.15, 0.35]$ for moraine dams and $r_f \in [0.35, 0.65]$ for ice dams. Discrete trapezoidal integration is normalized so $\sum (Q_t - Q_{\text{base}})\Delta t = V$ to machine precision.

### 4.2 Reach Rating Curves & Celerity

For each $\approx 500\text{ m}$ river reach with 2 km smoothed bed slope $S$, cross-sectional area $A(h)$ and top width $B(h)$ are extracted from the DEM perpendicular to the flow stem. Discharge and kinematic wave celerity are computed via Manning's equation with wetted perimeter $P(h) = B(h) + 2h$:

$$Q(h) = \frac{1}{n} A(h) \left(\frac{A(h)}{B(h) + 2h}\right)^{2/3} \sqrt{S}, \qquad c(h) = \frac{dQ}{dA}$$

Stage inversion $h(Q)$ uses log-log (power-law) interpolation between rating table nodes so $h \propto Q^{3/5}$ holds accurately even at shallow depths.

### 4.3 Storage-Consistent Mass-Conservative Muskingum–Cunge Routing

Standard variable-parameter Muskingum–Cunge drops the $\partial K / \partial t$ storage term when wave celerity $c(Q)$ accelerates during flood rises, causing artificial mass gain across steep multi-reach channels. Downstream implements the **storage-consistent predictor–corrector scheme** (Todini, 2007):

1. **Wave travel time & wedge weighting:**
   $$K = \frac{\Delta x}{c(Q_0)}, \qquad X = \min\!\left(0.5,\; \max\!\left(0,\; \frac{1}{2}\left(1 - \frac{Q_0}{B \, c \, S \, \Delta x}\right)\right)\right)$$
2. **Exact discrete continuity:** Physical reach storage $S_t = \Delta x \cdot A(Q_w)$ is updated via:
   $$S_t = S_{t-1} + \frac{\Delta t}{2}\left(I_t + I_{t-1} - O_t - O_{t-1}\right)$$
3. **Automatic Courant Stability:** Whenever $2KX > \Delta t$ (risk of $C_0 < 0$ dip), the reach is automatically subdivided into spatial sub-reaches; whenever $\Delta t > 2K(1-X)$ (risk of $C_2 < 0$ oscillation), the timestep $\Delta t$ is subdivided temporally.

### 4.4 Monte Carlo Uncertainty Quantification

Using a deterministic **Mulberry32 PRNG** paired with **antithetic variates** $(+z, -z)$ for rapid $p_{50}$ convergence, each ensemble draws $N$ parameter sets across five uncertainty sources:

1. **Breach Volume ($V$):** Lognormal around user slider ($\text{CV} = 25\%$, $\sigma_{\ln V} = 0.246$).
2. **Empirical Peak Discharge ($Q_p$):** Lognormal scatter around regression curve ($\sigma_{\ln Q_p} = 0.45$ moraine, $0.55$ ice).
3. **Channel Roughness ($n$):** Triangular distribution centered on user-selected Manning's $n$.
4. **Hydrograph Rise Fraction ($r_f$):** Uniform over dam-type physical bounds.
5. **DEM Vertical Error ($\delta$):** Normal $\mathcal{N}(0, \sigma^2)$ valley-wide elevation offset plus local village jitter $\mathcal{N}(0, (0.25\sigma)^2)$.

A corridor pixel $c$ on reach $r$ is inundated in run $i$ when:
$$h_{\text{peak}}(r, i) > \text{HAND}(c) + \delta_i$$

---

## 5. Complete Glossary of Terminologies

| Term / Symbol | Full Name / Definition | Role in Downstream |
| :--- | :--- | :--- |
| **GLOF** | **Glacial Lake Outburst Flood** | Sudden release of water from a lake dammed by glacier ice or a terminal/lateral moraine. |
| **DEM** | **Digital Elevation Model** | 3D raster grid of terrain elevation. Downstream uses **Copernicus GLO-30** (30 m horizontal resolution). |
| **HAND** | **Height Above Nearest Drainage** | Vertical elevation difference (in meters) between any terrain cell and the specific river cell into which it drains along D8 flow paths. |
| **D8 Flow Routing** | **Deterministic 8-Neighbor Flow Direction** | Hydrology algorithm assigning each DEM pixel's drainage direction to its steepest downhill neighbor among 8 adjacent cells. |
| **Pit / Depression Filling** | **Hydrological Conditioning** | Removing artificial single-pixel sinks in raw satellite DEMs so water flows continuously from the glacial lake to the basin outlet. |
| **Reach** | **River Channel Segment** | One of ~50–130 discrete ~500 m segments dividing the main river stem from glacial lake to valley outlet. |
| **Stage ($h$)** | **Water Surface Elevation Above Bed** | Height (in meters) of the flood wave surface above the local river channel bed in a given reach. |
| **Discharge ($Q$)** | **Volumetric Flow Rate ($\text{m}^3/\text{s}$)** | Volume of water passing a river cross-section per second. |
| **Peak Discharge ($Q_p$)** | **Maximum Breach Outflow ($\text{m}^3/\text{s}$)** | Highest flow rate released at the lake outlet during the breach hydrograph. |
| **Baseflow ($Q_{\text{base}}$)** | **Ambient River Flow ($\text{m}^3/\text{s}$)** | Background non-flood discharge in the river prior to the outburst wave arriving. |
| **Manning's $n$** | **Manning Roughness Coefficient** | Dimensionless friction parameter representing riverbed resistance ($0.035$ gravel, $0.060$ boulder-strewn Karakoram gorge, $0.100$ heavy debris). |
| **Wetted Perimeter ($P$)** | **Submerged Cross-Section Boundary ($\text{m}$)** | Length of the channel bed and banks in contact with water, approximated as $P(h) = B(h) + 2h$. |
| **Hydraulic Radius ($R$)** | **Flow Efficiency Ratio ($\text{m}$)** | Ratio of cross-sectional flow area to wetted perimeter: $R = A / P$. |
| **Kinematic Celerity ($c$)** | **Flood Wave Propagation Speed ($\text{m}/\text{s}$)** | Speed at which a discharge perturbation travels downstream ($c = dQ/dA$), typically $1.4\times$ to $1.6\times$ faster than mean water velocity. |
| **Muskingum–Cunge** | **1D Diffusive-Wave Routing Method** | Physically based river routing scheme matching the advection–diffusion wave equation using channel slope $S$, top width $B$, and celerity $c$. |
| **Hayami Solution** | **Analytical Diffusive-Wave Green's Function** | Exact closed-form mathematical solution for a linear advection–diffusion flood wave, used in benchmark **T2** to verify numerical accuracy. |
| **Courant Number** | **Numerical Wave Stability Ratio** | Dimensionless ratio $c\,\Delta t / \Delta x$ governing whether a wave crosses more than one spatial segment per timestep. |
| **Antithetic Variates** | **Variance-Reduction Monte Carlo Technique** | Pairing every random normal draw $+z$ with its mirror $-z$ so sample medians ($p_{50}$) converge several times faster for a fixed ensemble size $N$. |
| **$p_{10}, p_{50}, p_{90}$** | **10th, 50th (Median), and 90th Percentiles** | Uncertainty bounds across the $N$-member ensemble: 80% of simulated outcomes fall between $p_{10}$ and $p_{90}$. |
| **Riverfront Wave Arrival** | **Reach Surge Arrival Time ($\text{min}$)** | Time elapsed after breach initiation until river stage in the village's reach rises $> 0.5\text{ m}$ above baseflow (impacts bridges, KKH highway, and riverbanks). |
| **Terrace Pin vs. Direct Pin Hit** | **Settlement Topographic Exposure** | OpenStreetMap village centers often sit on elevated alluvial terraces ($+\text{HAND}$ meters above the river). A **Terrace** pin remains dry under clear-water stage even when the riverfront surge passes below. |
| **`corridor.bin.gz`** | **Compressed Floodplain Cell Mask** | Gzipped binary file storing all DEM pixels within $\text{HAND} \le 40\text{ m}$ of the river stem as packed `uint32` pixel index, `uint16` HAND (decimeters), and `uint16` reach ID. |

---

## 6. Repository Structure

```text
downstream/
├── pipeline/                        # Offline Python DEM & terrain preprocessing
│   ├── config/                      # Valley bounding boxes, lake coords & defaults
│   ├── scripts/                     # DEM conditioning, HAND, reach & bundle exporters
│   ├── tests/                       # Python geometry & HAND validation tests (T3, T4)
│   └── requirements.txt
├── web/                             # Client-side React Router + TypeScript application
│   ├── app/
│   │   ├── app.css                  # Tailwind v4 + MapLibre dark UI overrides
│   │   ├── root.tsx
│   │   └── routes/home.tsx          # Main SPA route entry
│   ├── public/data/                 # Precomputed static valley bundles
│   │   ├── hassanabad-hunza/        # meta.json, reaches.json, villages.json, hillshade.png, corridor.bin.gz
│   │   ├── passu-gojal/
│   │   └── deran-ishkoman/
│   ├── src/
│   │   ├── components/
│   │   │   ├── DownstreamApp.tsx    # Top-level state, Web Worker lifecycle, playback loop
│   │   │   ├── ValleyMap.tsx        # MapLibre GL JS v6 map, CanvasSource, hover/click popups
│   │   │   ├── floodCanvas.ts       # High-speed ImageData probability & depth rasterizer
│   │   │   ├── ControlSidebar.tsx   # Valley switcher, physical parameter sliders, hydrograph sparkline
│   │   │   ├── TimelineBar.tsx      # Probability vs. Wave Animation mode toggle & scrubber
│   │   │   ├── VillageTable.tsx     # Exposure table, CSV export, Stage-vs-HAND mini chart
│   │   │   └── MethodDrawer.tsx     # Physics summary, T1–T8 scorecard & limitations modal
│   │   ├── engine/
│   │   │   ├── types.ts             # Shared TypeScript domain interfaces
│   │   │   ├── rng.ts               # Deterministic Mulberry32 PRNG & percentile helpers
│   │   │   ├── hydrograph.ts        # Evans (1986) & Walder–Costa (1996) breach hydrographs
│   │   │   ├── rating.ts            # Precomputed n=1 rating tables & log-log stage inversion
│   │   │   ├── muskingum.ts         # Storage-consistent mass-conservative Muskingum–Cunge
│   │   │   ├── exposure.ts          # Corridor binary decoder & village/cell accumulators
│   │   │   ├── ensemble.ts          # Antithetic Monte Carlo orchestrator
│   │   │   └── loader.ts            # Cached static valley bundle fetcher
│   │   ├── utils/
│   │   │   └── scenarioShare.ts     # URL query state sync & CSV report generator
│   │   ├── workers/
│   │   │   └── sim.worker.ts        # Dedicated Web Worker with zero-copy ArrayBuffer transfer
│   │   └── vite-env.d.ts
│   ├── tests/
│   │   └── engine.test.ts           # Vitest verification suite (T1, T2, T5, T6, T7, T8)
│   ├── package.json
│   ├── react-router.config.ts       # Configured with ssr: false for static SPA deployment
│   └── vitest.config.ts
└── README.md
```

---

## 7. One-Command Copy-Paste Quickstart (A–Z Setup)

> **Note:** All three valley terrain bundles (`hassanabad-hunza`, `passu-gojal`, and `deran-ishkoman`) are already precomputed and committed in `web/public/data/`. You do **not** need to re-run the Python pipeline to launch or build the web app.

### Option A: Fast Launch (Run Tests + Build + Start App Immediately)

Copy and paste this single block from the repository root (`downstream/`):

```bash
cd web && \
npm install && \
npm run typecheck && \
npm run test && \
npm run build && \
npx vite preview --outDir build/client --port 4173
```

Then open **`http://localhost:4173`** in your browser.

---

### Option B: Full End-to-End Pipeline + Web App (From Scratch)

If you want to regenerate all three valley terrain bundles from Copernicus DEM data, run both Python and TypeScript test suites, build the static app, and serve it:

```bash
# 1. Run offline Python terrain pipeline & validation tests (T3, T4)
cd pipeline && \
python3 -m venv .venv && \
source .venv/bin/activate && \
pip install -r requirements.txt && \
pytest -v && \
python scripts/build_all_valleys.py --out ../web/public/data && \
deactivate && \

# 2. Install web dependencies, run TypeScript validation suite (T1, T2, T5–T8), build & preview
cd ../web && \
npm install && \
npm run typecheck && \
npm run test && \
npm run build && \
npx vite preview --outDir build/client --port 4173
```

---

## 8. Running the Offline Python Terrain Pipeline

If you are working inside `pipeline/` individually:

```bash
cd pipeline
source .venv/bin/activate

# Run synthetic terrain & HAND verification tests (T3 & T4)
pytest -v

# Build a single valley bundle
python scripts/build_valley.py --valley hassanabad-hunza --out ../web/public/data

# Or rebuild all three valleys at once
python scripts/build_all_valleys.py --out ../web/public/data
```

### What Each Generated Bundle File Contains

1. **`meta.json`**: Valley name, geographic bounding corners (`[lon, lat]` TL/TR/BR/BL), raster dimensions (`width × height`), `cellSizeM` (`30`), glacial lake breach coordinates, main stem centerline coordinates, and valley-specific defaults.
2. **`hillshade.png`**: Pre-rendered grayscale terrain relief raster aligned to `meta.corners`.
3. **`reaches.json`**: Array of ~500 m river reaches ordered upstream to downstream, each containing `distKm`, `lengthM`, smoothed `slope`, `bedZ`, and discrete cross-section lookup arrays `h[]`, `area[]`, and `topWidth[]`.
4. **`villages.json`**: OpenStreetMap settlements within the valley corridor, snapped to their nearest drainage pixel (`cellIndex`), river reach (`reachId`), and local elevation above the river (`hand` in meters).
5. **`corridor.bin.gz`**: Little-endian gzipped binary buffer storing all `N` floodplain cells with $\text{HAND} \le 40\text{ m}$ (`uint32 count`, `uint32[N] pixelIndex`, `uint16[N] handDecimeters`, `uint16[N] reachId`).

---

## 9. Running, Testing & Building the Web Application

All commands below run from `web/`:

| Command | Description |
| :--- | :--- |
| `npm run dev` | Start Vite + React Router hot-reload development server (`http://localhost:5173`). |
| `npm run typecheck` | Run `react-router typegen` and strict TypeScript compiler checks (`tsc`). |
| `npm run test` | Execute the Vitest hydrological & Monte Carlo validation suite (`T1, T2, T5, T6, T7, T8`). |
| `npm run build` | Compile the production static SPA bundle into `web/build/client/`. |
| `npx vite preview --outDir build/client` | Serve the production static bundle locally to verify workers and `.gz` asset loading. |

### Deploying to Static Hosting (Cloudflare Pages, Vercel, GitHub Pages, Netlify)

Because `react-router.config.ts` sets `ssr: false` and all computation runs in the browser Web Worker, the app requires **zero backend infrastructure**:

- **Build Command:** `npm run build`
- **Output Directory:** `build/client`
- **Root Directory:** `web`

*(Note: `fetchCorridor` in `src/engine/exposure.ts` automatically detects whether the CDN/server already decompressed `corridor.bin.gz` via `Content-Encoding: gzip` or served raw gzip bytes, decompressing via the browser's native `DecompressionStream` API when needed.)*

---

## 10. Verification & Validation Scorecard (T1–T8)

Every mathematical and numerical component of **Downstream** is covered by automated unit and integration tests across Python (`pytest`) and TypeScript (`vitest`):

| Test ID | Verification Check | Measured Benchmark | Acceptance Criterion |
| :---: | :--- | :--- | :---: |
| **T1** | **Mass Conservation** across 20 reaches ($V = 5\text{ M m}^3$, gentle $S=0.005$ & steep $S=0.05$) | `0.000%` error ($S=0.005$)<br>`0.070%` error ($S=0.05$) | `< 2.0%` volume error |
| **T2** | **Hayami Linear Diffusive-Wave Analytic Comparison** @ 15 km downstream | `1.33%` peak arrival error<br>`0.08%` peak attenuation error | `< 5.0%` error |
| **T3** | **DEM Trapezoidal Cross-Section Area $A(h)$** accuracy | `1.33%` @ 30 m grid<br>`0.53%` @ 15 m grid | `< 2.0%` error |
| **T4** | **Flow-Path HAND Elevation** on synthetic V-shaped valley | `0.00012 m` (float32 ULP) | `< 1.0 mm` error |
| **T5** | **Inverse Manning Rating $h(Q)$** vs. closed-form wide channel ($Q = 200\text{–}25{,}000\text{ m}^3/\text{s}$) | `< 0.01%` relative error | `< 1.0%` error |
| **T6** | **Volume Monotonicity** ($V_2 > V_1 \implies P_{\text{flood}}(V_2) \ge P_{\text{flood}}(V_1)$ across 100 random seeds) | `0` regressions | `0` regressions |
| **T7** | **Monte Carlo Ensemble Convergence** ($N=300$ vs. $N=2000$ at Nilt, Hunza, 34.6 km) | `147.00 min` vs `147.50 min` (`0.34%` diff) | `< 2.0%` median shift |
| **T8** | **Seeded Reproducibility** (`hassanabad-hunza`, `seed = 42`, $N = 300$) | Bit-identical arrays & percentiles | Exact deterministic match |

---

## 11. Scope, Assumptions & Physical Limitations

To ensure transparent interpretation by communities, researchers, and hackathon evaluators:

1. **Hypothetical Scenarios Only:** Breach volumes, dam failure modes, and roughness values are user-configurable scenario inputs—not live sensor feeds or lake-level telemetry.
2. **Clear-Water 1D Diffusive-Wave Physics:** The router models clear-water 1D flood propagation. It does **not** simulate hyperconcentrated debris-flow bulking, moraine sediment entrainment, ice-block jamming at narrow bridges, or backwater ponding behind temporary landslide dams.
3. **30 m Terrain Resolution:** Copernicus GLO-30 DEMs smooth narrow sub-30 m inner gorges and cannot resolve individual buildings, floodwalls, or culverts. Village exposure reflects terrain elevation at the OpenStreetMap settlement pin plus vertical DEM uncertainty $\sigma$.
4. **Terrace vs. Riverfront Interpretation:** High-terrace villages showing low direct pin inundation probability may still experience severe indirect impacts (loss of bridges, KKH road access, irrigation channels, and riverfront agricultural land) when the riverfront surge arrives.