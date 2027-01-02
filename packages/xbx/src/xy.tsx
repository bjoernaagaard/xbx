import { scaleLinear } from "d3-scale";
import { getUnsafe as at } from "effect/Array";

import { axisUnit } from "./catalog.ts";
import { CHART_WIDTH } from "./legibility.ts";
import { axisLabel } from "./result.ts";
import { themes } from "./svg.ts";

const patterns = ["none", "9 4", "2 3", "10 3 2 3"];

export const xyPlot = (
  headers: readonly string[],
  rows: readonly (readonly string[])[],
  intervals: boolean,
  linearCount: number
) => {
  const column = (index: number) => rows.map((row) => Number(at(row, index)));
  const offset = intervals ? 2 : 1;
  const fields = headers.slice(offset);
  const xLabel = headers.slice(0, offset).map(axisLabel).join(" – ");
  const yLabel = axisUnit(at(fields, 0)) || "Value";

  const series = fields.map((field, i) => ({
    label: axisLabel(field),
    step: i >= linearCount,
    values: column(i + offset),
  }));

  return {
    kind: "xy" as const,
    xLabel,
    yLabel,
    x: column(0),
    end: intervals ? Number(at(at(rows, rows.length - 1), 1)) : undefined,
    series,
  };
};

export type XYPlot = ReturnType<typeof xyPlot>;

const stroke = (index: number) => ({
  "data-series": index,
  stroke: at(themes.light.series, index),
  strokeDasharray: at(patterns, index),
  strokeWidth: 2.6,
  fill: "none",
});

const horizontalTicks = (min: number, max: number) => {
  const gap = (max - min) * 0.09;

  const inside = scaleLinear()
    .domain([min, max])
    .ticks(7)
    .filter((value) => value > min + gap && value < max - gap);

  return [min, ...inside, max];
};

// Gap: MUI puts its HTML legend outside the exported SVG. https://unpkg.com/@mui/x-charts@9.20.0/ChartsLegend/ChartsLegend.js
// Gap: MUI stepAfter draws a path; Chrome exposes individual vertices on polylines, not paths. https://unpkg.com/@mui/x-charts@9.20.0/LineChart/AnimatedLine.js
export const StepLine = ({
  chart,
  labelWidth = 0,
}: {
  chart: XYPlot;
  labelWidth?: number;
}) => {
  const { x, end, series, xLabel, yLabel } = chart;
  const left = 78;
  const right = CHART_WIDTH - 36;
  const keyWidth = 50;
  const columnWidth = 320;
  const columns = labelWidth + keyWidth + 10 <= columnWidth ? 2 : 1;
  const top = 26 * Math.ceil(series.length / columns) + 32;
  const bottom = top + 280;
  const tickBaseline = 27;
  const titleBaseline = bottom + tickBaseline + 28;
  const last = end ?? at(x, x.length - 1);
  const horizontal = scaleLinear([at(x, 0), last], [left, right]);
  const values = series.flatMap((line) => line.values);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const padding = (max - min || Math.abs(max) || 1) * 0.04;

  const vertical = scaleLinear(
    [min - padding, max + padding],
    [bottom, top]
  ).nice(6);

  const title = `${series.map((line) => line.label).join(", ")} by ${xLabel}`;

  return (
    <figure>
      <div role="img" aria-label={title}>
        <svg width={CHART_WIDTH} height={titleBaseline + 11} aria-label={title}>
          <g fontSize={14}>
            {series.map(({ label }, i) => (
              <g
                key={label}
                transform={`translate(${12 + (i % columns) * columnWidth},${14 + Math.floor(i / columns) * 26})`}
              >
                <polyline {...stroke(i)} points="0,0 40,0" />
                <text
                  data-key=""
                  x={keyWidth}
                  dominantBaseline="central"
                  fontWeight={600}
                >
                  {label}
                </text>
              </g>
            ))}
            <text
              data-title="y"
              textAnchor="middle"
              transform={`translate(20,${(top + bottom) / 2}) rotate(-90)`}
              fontWeight={600}
            >
              {yLabel}
            </text>
            <text
              data-title="x"
              textAnchor="middle"
              x={(left + right) / 2}
              y={titleBaseline}
              fontWeight={600}
            >
              {xLabel}
            </text>
            <line
              data-axis="x"
              x1={left}
              x2={right}
              y1={bottom}
              y2={bottom}
              stroke={themes.light.ink}
            />
            <line
              data-axis="y"
              x1={left}
              x2={left}
              y1={top}
              y2={bottom}
              stroke={themes.light.ink}
            />
            {horizontalTicks(at(x, 0), last).map((value) => (
              <g
                key={value}
                transform={`translate(${horizontal(value)},${bottom})`}
              >
                <line data-axis="tick" y2={5} stroke={themes.light.ink} />
                <text data-tick="x" y={tickBaseline} textAnchor="middle">
                  {value}
                </text>
              </g>
            ))}
            {vertical.ticks(6).map((value) => (
              <g
                key={value}
                transform={`translate(${left},${vertical(value)})`}
              >
                <line data-axis="tick" x2={-5} stroke={themes.light.ink} />
                <line
                  opacity={0.14}
                  x2={right - left}
                  stroke={themes.light.ink}
                />
                <text
                  data-tick="y"
                  x={-10}
                  textAnchor="end"
                  dominantBaseline="central"
                >
                  {value}
                </text>
              </g>
            ))}
            {series.map(({ values: data, step, label }, i) => {
              const points = data.flatMap((value, j) => {
                const y = vertical(value);
                const start = `${horizontal(at(x, j))},${y}`;
                const next = x[j + 1] ?? end;

                return step && next !== undefined
                  ? [start, `${horizontal(next)},${y}`]
                  : [start];
              });

              return (
                <polyline
                  key={label}
                  {...stroke(i)}
                  points={points.join(" ")}
                  data-plot=""
                />
              );
            })}
          </g>
        </svg>
      </div>
    </figure>
  );
};
