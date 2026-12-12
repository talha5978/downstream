import { DownstreamApp } from "../../src/components/DownstreamApp";

export function meta() {
    return [
        { title: "Downstream — Probabilistic GLOF Simulator" },
        {
            name: "description",
            content:
                "Client-side glacial lake outburst flood routing and Monte Carlo exposure simulator for Northern Pakistan valleys.",
        },
    ];
}

export default function Home() {
    return <DownstreamApp />;
}
