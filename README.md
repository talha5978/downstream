# DOWNSTREAM — Probabilistic Glacial Lake Outburst Flood (GLOF) Simulator

> **Disclaimer:** *Downstream* is a hypothetical GLOF scenario simulator built for education, disaster preparedness planning, and open hydrological modeling. It is **not** a real-time monitoring system, operational forecast, or official evacuation warning.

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
* An **offline Python terrain-conditioning pipeline** (`pipeline/`) that compresses 30 m Copernicus GLO-30 Digital Elevation Models (DEMs) into lightweight static valley bundles (`< 1 MB` per valley).
* A **100% client-side TypeScript hydrological engine running in a Web Worker** (`web/`) that executes a **300-member Monte Carlo ensemble** in seconds directly inside any modern browser—with zero backend servers, zero API keys, and full probabilistic uncertainty bands ($p_{10}, p_{50}, p_{90}$).

---

## 2. How It Is Solved (System Architecture)

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                   OFFLINE PYTHON PIPELINE (Run Once per Valley)            │
│                                                                            │
│  fetch_dem.py ──► condition.py ──► reaches.py ──► export.py                │
│  (GLO-30 DEM)     (UTM + HAND)     (500m Stems)   (Static Bundle)          │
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
* **Unit-Roughness Rating Tables ($n = 1$):** Reach cross-sectional geometry $A(h)$ and wetted perimeter $P(h)$ depend only on terrain. By precomputing $Q_1(h) = A \cdot R^{2/3} \cdot \sqrt{S}$ once per reach and scaling by $1/n$ at runtime, each Monte Carlo member avoids redundant geometry calculations and heap allocations.
* **Zero-Copy Web Worker Transferables:** Large output buffers (`cellFloodProb`, `repStages`, `outletHydrograph`, `medianPeakStages`) are transferred from `sim.worker.ts` back to the UI thread using `Transferable` `ArrayBuffer` ownership transfer.
* **Direct `ImageData` Canvas Rendering:** Rather than pushing tens of thousands of GeoJSON polygons to MapLibre, corridor flood probabilities and time-stepped wave depths are rasterized directly into an offscreen HTML5 `<canvas>` (`< 2 ms` per frame) and draped over the terrain hillshade via a MapLibre `CanvasSource`.

---

## 3. Target Valleys

Three valleys across Gilgit-Baltistan are pre-built and bundled, spanning distinct dam types, stem lengths, and topographic regimes to demonstrate valley-agnostic generalization:

| Valley ID | Name & Region | Glacial Source | Dam Regime | Stem Length | Hydrological Character |
| :--- | :--- | :--- | :--- | :---: | :--- |
| `hassanabad-hunza` | **Hassanabad – Hunza** | Shisper Glacier | Ice-dammed | ~65 km | Steep gorge with high river terraces; strong wave attenuation and severe riverfront bridge/KKH exposure. |
| `passu-gojal` | **Passu – Gojal** | Passu Glacier | Ice / Moraine | ~24 km | Short, rapid runout into Upper Hunza with short warning lead times and broader valley-floor exposure. |
| `deran-ishkoman` | **Deran – Ishkoman** | Bad Swat / Karambar | Moraine-dammed | ~55 km | Separate Ghizer watershed demonstrating cross-basin portability of the DEM conditioning and routing pipeline. |

*(Adding any new valley requires only adding its bounding box and lake coordinates to `pipeline/config/valleys.yaml` and running the four-stage Python pipeline.)*

---

## 4. Scientific & Mathematical Methodology

### 4.1 Terrain Conditioning & Flow-Path HAND (`pipeline/`)
1. **UTM Reprojection & Pit Filling:** Copernicus GLO-30 30 m DEM tiles (`N36_00_E073_00`, `N36_00_E074_00`) are projected to local UTM coordinates, hydrologically breached/filled to enforce monotonic D8 drainage, and used to extract the main drainage stem.
2. **Flow-Path HAND (Height Above Nearest Drainage):** Every grid cell $(r, c)$ is traced downstream along D8 flow directions to the nearest drainage cell $(r_d, c_d)$:
   $$\text{HAND}(r, c) = \max\big(0,\; z(r, c) - z(r_d, c_d)\big)$$
   Cells within $\text{HAND} \le 40\text{ m}$ form the active floodplain corridor mask, packed into `corridor.bin.gz` with each cell's `reachId`, `HAND` height (in decimeters), and pixel index.
3. **500 m Reach Segmentation:** The main river stem is partitioned into uniform reaches of length $\Delta x \approx 500\text{ m}$ with smoothed bed slope $S_0$ and terrain-derived cross-sectional rating tables $A(h)$ and $Q_1(h)$ evaluated at 41 stage breakpoints ($0\text{ m}$ to $40\text{ m}$).

### 4.2 Breach Hydrograph Generation (`web/src/engine/breach.ts`)
Given released lake volume $V$ ($\text{m}^3$) and dam type, empirical peak breach discharge $Q_p$ ($\text{m}^3/\text{s}$) is sampled around published regression relationships:
* **Ice-dammed breach (Walder & Costa, 1996):**
  $$Q_{p,\text{med}} = 46 \cdot \left(\frac{V}{10^6}\right)^{0.66}$$
* **Moraine-dammed breach (Evans, 1986):**
  $$Q_{p,\text{med}} = 0.72 \cdot V^{0.53}$$
* **Asymmetric Skew-Normal Hydrograph:** Normalized so $\int_0^T \big(Q(t) - Q_{\text{base}}\big)\,dt = V$ exactly, preserving total flood volume across every ensemble realization.

### 4.3 Storage-Consistent Muskingum–Cunge Routing (`web/src/engine/routing.ts`)
Flood waves are routed reach-by-reach using variable-parameter Muskingum–Cunge routing evaluated at the reference discharge $Q_{\text{ref}} = \tfrac{1}{3}(Q_j^n + Q_{j+1}^n + Q_j^{n+1})$:
* **Kinematic wave celerity:** $c = \dfrac{dQ}{dA}\Big|_{Q_{\text{ref}}}$
* **Courant number:** $C = \dfrac{c\,\Delta t}{\Delta x}$
* **Diffusion parameter:** $D = \dfrac{Q_{\text{ref}}}{B\,S_0\,c\,\Delta x}$, where top width $B = \dfrac{dA}{dh}$
* **Routing weights:**
  $$C_0 = \frac{-1 + C + D}{1 + C + D}, \qquad C_1 = \frac{1 + C - D}{1 + C + D}, \qquad C_2 = \frac{1 - C + D}{1 + C + D}$$
  $$Q_{j+1}^{n+1} = \max\Big(Q_{\text{base}},\; C_0 Q_j^{n+1} + C_1 Q_j^n + C_2 Q_{j+1}^n\Big)$$
* **Mass Conservation Guarantee:** At the end of every simulation step, reach storage is updated directly from boundary flux divergence ($S_j^{n+1} = S_j^n + \Delta t (Q_{\text{in}} - Q_{\text{out}})$) and inverted via log-log rating table lookup to obtain exact water stage $h_j^{n+1}$.

### 4.4 Antithetic Monte Carlo Uncertainty (`web/src/engine/ensemble.ts`)
Each ensemble of size $N \in \{100, 300, 500\}$ pairs samples $(u_1, u_2, u_3)$ with their antithetic complements $(1 - u_1, 1 - u_2, 1 - u_3)$ driven by a deterministic **Mulberry32** PRNG:
1. **Peak Breach Factor ($u_1$):** Log-normal multiplier around $Q_{p,\text{med}}$ ($\sigma_{\ln Q} = 0.35$).
2. **Channel Roughness Multiplier ($u_2$):** Log-normal perturbation around user Manning's $n$ ($\sigma_{\ln n} = 0.20$).
3. **DEM Vertical Error Offset ($u_3$):** Gaussian terrain uncertainty $\Delta z \sim \mathcal{N}(0, \sigma_{\text{DEM}}^2)$, shifting effective cell inundation thresholds to $\text{HAND}_{\text{eff}} = \max(0, \text{HAND} + \Delta z)$.

---

## 5. Complete Glossary of Terminologies

| Term / Symbol | Full Name | Plain-English & Technical Meaning in *Downstream* |
| :--- | :--- | :--- |
| **GLOF** | Glacial Lake Outburst Flood | Sudden release of water from a lake dammed by glacier ice or a terminal moraine, generating a high-energy downstream flood wave. |
| **DEM** | Digital Elevation Model | Gridded 3D elevation dataset. *Downstream* uses Copernicus GLO-30 (30 m horizontal resolution). |
| **HAND** | Height Above Nearest Drainage | Vertical elevation difference (in meters) between a terrain cell and the river bed cell it drains into. A cell floods when river stage $h > \text{HAND}_{\text{eff}}$. |
| **D8 Flow Routing** | Deterministic 8-Neighbor Flow | Terrain algorithm that routes water from each grid cell to whichever of its 8 adjacent neighbors has the steepest downward slope. |
| **Manning's $n$** | Manning Roughness Coefficient | Dimensionless empirical parameter ($\text{s/m}^{1/3}$) measuring channel bed friction from boulders, gravel, and vegetation. Higher $n$ slows waves and raises stage. |
| **Muskingum–Cunge** | Diffusive Wave Routing Method | Physics-based 1D river routing scheme that approximates the Saint-Venant equations by matching numerical diffusion to physical wave attenuation. |
| **Celerity ($c$)** | Flood Wave Speed | Speed ($dQ/dA$, in $\text{m/s}$) at which a flood peak travels downstream—typically $1.3\times$ to $1.7\times$ faster than average water velocity. |
| **Courant Number ($C$)** | Dimensionless Wave Number | Ratio $c\,\Delta t / \Delta x$ comparing wave travel distance per time step against reach length $\Delta x$. |
| **Rating Table** | Stage–Discharge–Area Curve | Lookup table mapping river water depth $h$ (stage) to cross-sectional area $A(h)$ and unit-roughness conveyance $Q_1(h)$. |
| **Antithetic Variates** | Variance-Reduction Sampling | Monte Carlo technique pairing each uniform random draw $u$ with $1 - u$, cutting estimator variance and accelerating percentile convergence. |
| **Mulberry32** | Seeded 32-Bit PRNG | Fast, deterministic pseudo-random number generator ensuring identical seeds produce bit-identical ensembles across browsers. |
| **$p_{10}, p_{50}, p_{90}$** | 10th, 50th, 90th Percentiles | Probabilistic bounds: $p_{50}$ is the median outcome; $p_{10}\text{–}p_{90}$ spans the central 80% confidence interval across ensemble runs. |
| **Riverfront Wave** | Reach Surge Arrival Time | Time (minutes after breach) when river stage at a village's adjacent reach rises $> 0.5\text{ m}$ above baseflow (affecting bridges, KKH road, and riverbanks). |
| **Terrace Pin** | Elevated Village Center | Settlement whose OpenStreetMap pin sits on an elevated alluvial bench ($\text{HAND} > h_{\text{peak}}$) above modeled clear-water flood stage. |
| **Web Worker** | Background Browser Thread | Dedicated JS thread (`sim.worker.ts`) executing all Monte Carlo physics off the main UI thread so map panning and playback stay at 60 fps. |

---

## 6. Repository Structure

```text
downstream/
├── README.md                         # This A–Z technical documentation & guide
├── pipeline/                         # Offline Python DEM conditioning & bundle builder
│   ├── config/
│   │   └── valleys.yaml              # Valley bounding boxes, breach coords & defaults
│   ├── data/
│   │   └── raw_tiles/                # Copernicus GLO-30 GeoTIFF DEM tiles
│   ├── work/                         # Intermediate conditioned DEM, HAND & reach grids
│   │   ├── hassanabad-hunza/
│   │   ├── passu-gojal/
│   │   └── deran-ishkoman/
│   ├── tests/
│   │   └── test_terrain.py           # Synthetic DEM & HAND verification tests (T3, T4)
│   ├── fetch_dem.py                  # Stage 1: Download Copernicus GLO-30 DEM tiles
│   ├── condition.py                  # Stage 2: UTM reprojection, pit fill & HAND raster
│   ├── reaches.py                    # Stage 3: 500 m stem segmentation & rating tables
│   ├── export.py                     # Stage 4: Pack compressed web bundle into public/data/
│   └── requirements.txt              # Python dependencies (numpy, scipy, rasterio, pytest)
└── web/                              # 100% client-side React + TypeScript application
    ├── public/data/                  # Pre-built static bundles served to the browser
    │   ├── hassanabad-hunza/         # meta.json, reaches.json, villages.json,
    │   ├── passu-gojal/              # hillshade.png, corridor.bin.gz
    │   └── deran-ishkoman/
    ├── src/
    │   ├── components/
    │   │   ├── DownstreamApp.tsx     # Main layout, URL state sync, worker lifecycle
    │   │   ├── ControlSidebar.tsx    # Scenario parameters, presets, outlet hydrograph
    │   │   ├── ValleyMap.tsx         # MapLibre GL JS hillshade, CanvasSource, pins
    │   │   ├── VillageTable.tsx      # Exposure KPIs, CSV export, Stage-vs-HAND chart
    │   │   ├── TimelineBar.tsx       # Probability vs. Wave Animation playback controls
    │   │   ├── MethodDrawer.tsx      # In-app equations & T1–T8 validation summary
    │   │   └── floodCanvas.ts        # Offscreen ImageData rasterizer
    │   ├── engine/
    │   │   ├── breach.ts             # Walder–Costa & Evans breach hydrographs
    │   │   ├── rating.ts             # Log-log stage/area/discharge interpolation
    │   │   ├── routing.ts            # Storage-consistent Muskingum–Cunge solver
    │   │   ├── ensemble.ts           # Antithetic Monte Carlo & percentile aggregator
    │   │   ├── loader.ts             # Binary corridor.bin.gz unpacker
    │   │   ├── prng.ts               # Mulberry32 deterministic PRNG
    │   │   └── types.ts              # Shared TypeScript interfaces
    │   ├── workers/
    │   │   └── sim.worker.ts         # Off-main-thread simulation worker
    │   ├── utils/
    │   │   └── scenarioShare.ts      # Query-string state sync & CSV generator
    │   └── tests/
    │       └── engine.test.ts        # Hydrological verification tests (T1, T2, T5–T8)
    └── package.json                  # Vite, React Router, MapLibre GL, Tailwind, Vitest
```

---

## 7. One-Command Copy-Paste Quickstart (A–Z Setup)

All three pre-built valley bundles (`hassanabad-hunza`, `passu-gojal`, `deran-ishkoman`) are already committed inside `web/public/data/`.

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
cd pipeline && \
python3 -m venv .venv && \
source .venv/bin/activate && \
pip install -r requirements.txt && \
pytest -v && \
python fetch_dem.py --valley hassanabad-hunza && \
python condition.py --valley hassanabad-hunza && \
python reaches.py --valley hassanabad-hunza && \
python export.py --valley hassanabad-hunza && \
python fetch_dem.py --valley passu-gojal && \
python condition.py --valley passu-gojal && \
python reaches.py --valley passu-gojal && \
python export.py --valley passu-gojal && \
python fetch_dem.py --valley deran-ishkoman && \
python condition.py --valley deran-ishkoman && \
python reaches.py --valley deran-ishkoman && \
python export.py --valley deran-ishkoman && \
deactivate && \
cd ../web && \
npm install && \
npm run typecheck && \
npm run test && \
npm run build && \
npx vite preview --outDir build/client --port 4173
```

---

## 8. Running the Offline Python Terrain Pipeline

Use these commands whenever you modify `pipeline/config/valleys.yaml` or add a new valley:

```bash
cd pipeline
source .venv/bin/activate

# Run synthetic terrain & HAND verification tests (T3 & T4)
pytest -v

# Build a single valley bundle (e.g., Hassanabad – Hunza)
python fetch_dem.py --valley hassanabad-hunza
python condition.py --valley hassanabad-hunza
python reaches.py --valley hassanabad-hunza
python export.py --valley hassanabad-hunza

# Build the remaining two valley bundles (Passu – Gojal & Deran – Ishkoman)
python fetch_dem.py --valley passu-gojal && \
python condition.py --valley passu-gojal && \
python reaches.py --valley passu-gojal && \
python export.py --valley passu-gojal

python fetch_dem.py --valley deran-ishkoman && \
python condition.py --valley deran-ishkoman && \
python reaches.py --valley deran-ishkoman && \
python export.py --valley deran-ishkoman
```

Each valley build writes five static files into `web/public/data/<valley-id>/`:
* `meta.json` — Valley bounding corners, stem length, lake breach coordinates, and default parameters.
* `hillshade.png` — Shaded relief backdrop rendered from the UTM DEM.
* `corridor.bin.gz` — Gzip-compressed binary array of active floodplain pixels (`HAND <= 40 m`).
* `reaches.json` — 500 m channel reaches with precomputed $A(h)$ and $Q_1(h)$ rating tables.
* `villages.json` — OpenStreetMap settlements snapped to their nearest stem reach with pin `HAND` elevation.

---

## 9. Running, Testing & Building the Web Application

```bash
cd web

# Start interactive development server with hot module reload
npm run dev

# Run TypeScript strict typecheck
npm run typecheck

# Run automated physics & Monte Carlo unit tests (T1, T2, T5–T8)
npm run test

# Build optimized static production bundle (outputs to web/build/client/)
npm run build

# Preview production static bundle locally
npx vite preview --outDir build/client --port 4173
```

### Deploying to Any Static Host
Because *Downstream* requires zero backend servers, deploy the contents of `web/build/client/` directly to **Cloudflare Pages**, **Vercel**, **Netlify**, or **GitHub Pages**.

---

## 10. Verification & Validation Scorecard (T1–T8)

All eight automated verification tests pass in `pytest` and `vitest`:

| ID | Test Name | Suite | Verification Criterion | Status |
| :--- | :--- | :--- | :--- | :---: |
| **T1** | Breach Volume Conservation | `engine.test.ts` | Integrated excess hydrograph $\int (Q(t) - Q_0)\,dt$ matches target $V$ within $< 0.5\%$. | PASS |
| **T2** | Uniform Steady-State Exactness | `engine.test.ts` | Constant inflow $Q_0$ converges to exact normal depth $h_n$ across all reaches. | PASS |
| **T3** | Synthetic V-Valley HAND | `test_terrain.py` | Computed flow-path HAND on an analytic V-shaped canyon matches exact height within $< 0.1\text{ m}$. | PASS |
| **T4** | Pit-Filled Monotonic Drainage | `test_terrain.py` | Conditioned DEM contains zero interior sinks and strictly non-increasing bed elevation along the stem. | PASS |
| **T5** | Muskingum–Cunge Mass Balance | `engine.test.ts` | Cumulative inflow volume equals outflow volume plus final reach storage within $< 0.1\%$. | PASS |
| **T6** | Analytic Wave Speed & Attenuation | `engine.test.ts` | Flood peak celerity matches kinematic theory $c = dQ/dA$ and peak attenuates monotonically with distance. | PASS |
| **T7** | Deterministic Seed Reproducibility | `engine.test.ts` | Identical inputs and RNG seed produce bit-identical probabilities, arrival percentiles, and hydrographs. | PASS |
| **T8** | Antithetic Variance Reduction | `engine.test.ts` | Antithetic sampling achieves lower standard error than crude Monte Carlo at equal ensemble size $N$. | PASS |

---

## 11. Scope, Assumptions & Physical Limitations

To interpret results responsibly, note the intentional physical boundaries of a 1D-to-HAND screening model:

1. **Clear-Water Newtonian Flow Only:** *Downstream* models clear-water flood routing and does not simulate hyperconcentrated debris flows, landslide damming, moraine bulking, or channel aggradation/erosion during the event.
2. **1D Cross-Sectional Routing + Planar HAND Projection:** Water surface elevation is assumed horizontal across each 500 m reach cross-section; 2D momentum effects (super-elevation around sharp canyon bends, backwater ponding at tributary confluences, and bridge pier blockage) are not resolved.
3. **30 m Satellite DEM Resolution:** Copernicus GLO-30 elevations average terrain over $30\text{ m} \times 30\text{ m}$ pixels and cannot resolve narrow incised inner gorges, floodwalls, or individual building plinths—hence the explicit DEM elevation uncertainty parameter ($\sigma$).
4. **Point-Pin Settlement Representation:** Village inundation probabilities evaluate terrain at the OpenStreetMap settlement center pin; low-lying agricultural terraces, roads, and bridges near the riverfront may flood even when a village's main terrace pin remains dry.