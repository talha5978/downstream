/** Deterministic seeded PRNG (Mulberry32) and statistical distribution samplers. */
export class SeededRNG {
    private state: number;

    constructor(seed: number) {
        this.state = seed >>> 0;
    }

    /** Uniform random float in [0, 1) */
    next(): number {
        this.state = (this.state + 0x6d2b79f5) >>> 0;
        let t = this.state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    /** Uniform random float in [min, max) */
    uniform(min: number, max: number): number {
        return min + (max - min) * this.next();
    }

    /** Standard normal N(mean, std^2) via Box-Muller transform */
    normal(mean = 0, std = 1): number {
        if (std <= 0) return mean;
        const u1 = Math.max(1e-12, this.next());
        const u2 = this.next();
        const z = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
        return mean + std * z;
    }

    /** Lognormal with specified median and log-space std dev (sigmaLn) */
    lognormalMedian(median: number, sigmaLn: number): number {
        if (sigmaLn <= 0) return median;
        return median * Math.exp(this.normal(0, sigmaLn));
    }

    /** Triangular distribution on [min, max] with mode in [min, max] */
    triangular(min: number, mode: number, max: number): number {
        if (max <= min) return min;
        const m = Math.min(max, Math.max(min, mode));
        const u = this.next();
        const fc = (m - min) / (max - min);
        if (u < fc) {
            return min + Math.sqrt(u * (max - min) * (m - min));
        }
        return max - Math.sqrt((1 - u) * (max - min) * (max - m));
    }
}

/** Linear-interpolated percentile (p in [0, 1]) over a numeric array. */
export function percentile(values: number[], p: number): number | null {
    if (values.length === 0) return null;
    const sorted = Float64Array.from(values).sort();
    const idx = p * (sorted.length - 1);
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    if (lo === hi) return sorted[lo];
    const w = idx - lo;
    return sorted[lo] * (1 - w) + sorted[hi] * w;
}
