import { Schema } from "effect";
import { createRoot } from "react-dom/client";
import Plot from "react-plotly.js";

import { CAPACITY, CATEGORY, GENERATION, Rows } from "./rows.ts";

const SolarChart = ({ rows }: { rows: typeof Rows.Type }) => {
  const states = rows.map((row) => row[CATEGORY]);

  return (
    <Plot
      data={[
        {
          name: CAPACITY,
          type: "bar",
          x: states,
          y: rows.map((row) => row[CAPACITY]),
        },
        {
          mode: "lines+markers",
          name: GENERATION,
          type: "scatter",
          x: states,
          y: rows.map((row) => row[GENERATION]),
          yaxis: "y2",
        },
      ]}
      layout={{
        height: 480,
        legend: { orientation: "h", y: 1.12 },
        title: { text: "Solar capacity and generation by state" },
        width: 1050,
        yaxis: { title: { text: CAPACITY } },
        yaxis2: {
          overlaying: "y",
          side: "right",
          title: { text: GENERATION },
        },
      }}
    />
  );
};

const root = document.querySelector("#root");

if (root === null) {
  throw new Error("Missing #root");
}

const response = await fetch("/solar.json");
const rows = Schema.decodeSync(Rows)(await response.text());

createRoot(root).render(<SolarChart rows={rows} />);
