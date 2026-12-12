import { fetchCorridor } from "./exposure";
import type { CorridorData, Reach, ValleyMeta, Village } from "./types";

export interface ValleyBundle {
    meta: ValleyMeta;
    reaches: Reach[];
    villages: Village[];
    corridor: CorridorData;
    hillshadeUrl: string;
}

const bundleCache = new Map<string, Promise<ValleyBundle>>();

export function loadValleyBundle(valleyId: string): Promise<ValleyBundle> {
    const cached = bundleCache.get(valleyId);
    if (cached) return cached;

    const base = `/data/${valleyId}`;
    const promise = Promise.all([
        fetch(`${base}/meta.json`).then((r) => {
            if (!r.ok)
                throw new Error(
                    `Failed to load ${base}/meta.json (${r.status})`,
                );
            return r.json() as Promise<ValleyMeta>;
        }),
        fetch(`${base}/reaches.json`).then((r) => {
            if (!r.ok)
                throw new Error(
                    `Failed to load ${base}/reaches.json (${r.status})`,
                );
            return r.json() as Promise<Reach[]>;
        }),
        fetch(`${base}/villages.json`).then((r) => {
            if (!r.ok)
                throw new Error(
                    `Failed to load ${base}/villages.json (${r.status})`,
                );
            return r.json() as Promise<Village[]>;
        }),
        fetchCorridor(`${base}/corridor.bin.gz`),
    ]).then(([meta, reaches, villages, corridor]) => ({
        meta,
        reaches,
        villages,
        corridor,
        hillshadeUrl: `${base}/hillshade.png`,
    }));

    bundleCache.set(valleyId, promise);
    promise.catch(() => bundleCache.delete(valleyId));
    return promise;
}
