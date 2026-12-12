/// <reference lib="webworker" />

import { runEnsemble } from "../engine/ensemble";
import type {
    CorridorData,
    EnsembleResult,
    Reach,
    ScenarioInput,
    Village,
} from "../engine/types";

export interface SimWorkerRequest {
    type: "run";
    requestId: number;
    reaches: Reach[];
    villages: Village[];
    corridor: CorridorData;
    scenario: ScenarioInput;
}

export type SimWorkerResponse =
    | { type: "result"; requestId: number; result: EnsembleResult }
    | { type: "error"; requestId: number; message: string };

const ctx: DedicatedWorkerGlobalScope =
    self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (event: MessageEvent<SimWorkerRequest>) => {
    const msg = event.data;
    if (msg.type !== "run") return;

    try {
        const result = runEnsemble(
            msg.reaches,
            msg.villages,
            msg.corridor,
            msg.scenario,
        );
        const transferables: Transferable[] = [
            result.outletHydrograph.buffer,
            result.repStages.buffer,
            result.medianPeakStages.buffer,
            result.cellFloodProb.buffer,
        ];
        ctx.postMessage(
            {
                type: "result",
                requestId: msg.requestId,
                result,
            } satisfies SimWorkerResponse,
            transferables,
        );
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        ctx.postMessage({
            type: "error",
            requestId: msg.requestId,
            message,
        } satisfies SimWorkerResponse);
    }
};
