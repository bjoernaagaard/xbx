import { scaleLinear, scaleUtc } from "d3-scale";
import { getUnsafe as at } from "effect/Array";

import { axisUnit } from "./catalog.ts";
import { CHART_WIDTH } from "./legibility.ts";
import { axisLabel, parseIsoDate } from "./result.ts";
import { themes } from "./svg.ts";

const patterns = ["none", "9 4", "2 3", "10 3 2 3"];

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const EDGE_PAD = 12;
const LABEL_GAP = 10;
const TICK_TEXT_GAP = 10;
const MIN_PLOT_WIDTH = 150;
const SHORTER_IN_SCIENTIFIC = 10_000;

// Upstream: D3 rounds tick steps to 1, 2 or 5 and can draw √2.5 times the requested intervals. https://github.com/d3/d3-array/blob/main/src/ticks.js
const MAX_INTERVALS_PER_TICK = Math.sqrt(2.5);

const plain = new Intl.NumberFormat("en", {
  useGrouping: false,
  maximumSignificantDigits: 15,
});

const grouped = new Intl.NumberFormat("en", {
  useGrouping: "always",
  maximumSignificantDigits: 15,
});

const scientific = new Intl.NumberFormat("en", {
  notation: "scientific",
  maximumSignificantDigits: 15,
});

const tickFormatter = (ticks: readonly number[], crowded: boolean) => {
  const nonZero = ticks
    .values()
    .map(Math.abs)
    .filter((value) => value > 0)
    .toArray();

  const largest = nonZero.length === 0 ? 0 : Math.max(...nonZero);
  const smallest = nonZero.length === 0 ? 1 : Math.min(...nonZero);

  const useSci =
    (crowded && largest >= SHORTER_IN_SCIENTIFIC) ||
    largest >= 1e9 ||
    smallest < 0.0001;

  let formatter = plain;

  if (useSci) {
    formatter = scientific;
  } else if (largest >= SHORTER_IN_SCIENTIFIC) {
    formatter = grouped;
  }

  return (value: number) => (value === 0 ? "0" : formatter.format(value));
};

const dateFormatter = (ticks: readonly Date[]) => {
  const allJan1 = ticks.every(
    (date) => date.getUTCMonth() === 0 && date.getUTCDate() === 1
  );

  if (allJan1) {
    return (date: Date) => String(date.getUTCFullYear());
  }

  const allDay1 = ticks.every((date) => date.getUTCDate() === 1);

  if (allDay1) {
    return (date: Date) =>
      `${at(MONTHS, date.getUTCMonth())} ${date.getUTCFullYear()}`;
  }

  return (date: Date) => date.toISOString().slice(0, 10);
};

const intervalLabel = (start: string, stop: string) => {
  const a = axisLabel(start);
  const b = axisLabel(stop);

  const left =
    /^(?<base>.+?)\s+(?:from|start)(?<unit>\s*\((?:[^()]|\([^()]*\))+\))?$/iu.exec(
      a
    );

  const right =
    /^(?<base>.+?)\s+(?:to|end)(?<unit>\s*\((?:[^()]|\([^()]*\))+\))?$/iu.exec(
      b
    );

  const base = left?.groups?.["base"];
  const other = right?.groups?.["base"];
  const unit = left?.groups?.["unit"]?.trim() ?? "";

  if (
    base !== undefined &&
    other !== undefined &&
    base.toLowerCase() === other.toLowerCase() &&
    unit === (right?.groups?.["unit"]?.trim() ?? "")
  ) {
    return unit === "" ? base : `${base} ${unit}`;
  }

  return `${a} – ${b}`;
};

export interface XYWidths {
  series: number;
  xTick: number;
  yTick: number;
  yTitle: number;
}

const DEFAULT_WIDTHS: XYWidths = { series: 0, xTick: 0, yTick: 0, yTitle: 0 };

export const xyPlot = (
  headers: readonly string[],
  rows: readonly (readonly string[])[],
  intervals: boolean,
  linearCount: number
) => {
  const numericColumn = (index: number) =>
    rows.map((row) => Number(at(row, index)));

  const firstX = at(at(rows, 0), 0);
  const xKind = parseIsoDate(firstX) === null ? "number" : "date";

  const parseX = (raw: string) =>
    xKind === "date" ? (parseIsoDate(raw) ?? Number.NaN) : Number(raw);

  const offset = intervals ? 2 : 1;
  const fields = headers.slice(offset);

  const xLabel = intervals
    ? intervalLabel(at(headers, 0), at(headers, 1))
    : axisLabel(at(headers, 0));

  const yLabel = axisUnit(at(fields, 0)) || "Value";

  const series = fields.map((field, i) => ({
    label: axisLabel(field),
    step: i >= linearCount,
    values: numericColumn(i + offset),
  }));

  const lastEndRaw = intervals ? at(at(rows, rows.length - 1), 1) : undefined;

  return {
    kind: "xy" as const,
    xKind,
    xLabel,
    yLabel,
    x: rows.map((row) => parseX(at(row, 0))),
    end: lastEndRaw === undefined ? undefined : parseX(lastEndRaw),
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

const horizontalAxis = (
  min: number,
  max: number,
  left: number,
  right: number,
  measuredTickWidth: number
) => {
  const plotWidth = right - left;
  const need = (measuredTickWidth || 32) + LABEL_GAP;

  const fitting =
    measuredTickWidth > 0
      ? Math.floor(plotWidth / need / MAX_INTERVALS_PER_TICK)
      : 6;

  const raw = scaleLinear([min, max], [left, right]);
  const maxCount = Math.min(Math.max(fitting, 2), 6);

  for (let count = maxCount; count >= 2; count -= 1) {
    const candidate = raw.ticks(count);

    if (
      candidate.length >= 2 &&
      (measuredTickWidth === 0 ||
        candidate.length === 2 ||
        raw(at(candidate, 1)) - raw(at(candidate, 0)) >= need)
    ) {
      return {
        scale: raw,
        ticks: candidate,
        crowded: measuredTickWidth > 0 && fitting < 2,
      };
    }
  }

  const fallback = raw.ticks(2);

  if (fallback.length >= 2) {
    return { scale: raw, ticks: fallback, crowded: true };
  }

  const niced = scaleLinear([min, max], [left, right]).nice(2);

  return { scale: niced, ticks: niced.ticks(2), crowded: true };
};

const isUtcMidnight = (date: Date) =>
  date.getUTCHours() === 0 &&
  date.getUTCMinutes() === 0 &&
  date.getUTCSeconds() === 0 &&
  date.getUTCMilliseconds() === 0;

const dateTicksFit = (
  scale: (value: Date) => number,
  ticks: readonly Date[],
  need: number
) =>
  ticks.every(
    (tick, i) => i === 0 || scale(tick) - scale(at(ticks, i - 1)) >= need
  );

const horizontalDateAxis = (
  min: number,
  max: number,
  left: number,
  right: number,
  measuredTickWidth: number
) => {
  const plotWidth = right - left;
  const need = (measuredTickWidth || 64) + LABEL_GAP;
  const scale = scaleUtc([new Date(min), new Date(max)], [left, right]);

  const fitting = measuredTickWidth > 0 ? Math.floor(plotWidth / need) : 6;

  const maxCount = Math.min(Math.max(fitting, 2), 6);

  for (let count = maxCount; count >= 2; count -= 1) {
    const candidate = scale.ticks(count).filter(isUtcMidnight);

    if (
      candidate.length >= 2 &&
      (measuredTickWidth === 0 ||
        candidate.length === 2 ||
        dateTicksFit(scale, candidate, need))
    ) {
      const format = dateFormatter(candidate);

      return {
        position: (ms: number) => scale(new Date(ms)),
        ticks: candidate.map((date) => ({
          value: date.getTime(),
          label: format(date),
        })),
      };
    }
  }

  const endpoints = [new Date(min), new Date(max)];
  const format = dateFormatter(endpoints);

  return {
    position: (ms: number) => scale(new Date(ms)),
    ticks: endpoints.map((date) => ({
      value: date.getTime(),
      label: format(date),
    })),
  };
};

const horizontalNumberAxis = (
  min: number,
  max: number,
  left: number,
  right: number,
  measuredTickWidth: number
) => {
  const { scale, ticks, crowded } = horizontalAxis(
    min,
    max,
    left,
    right,
    measuredTickWidth
  );

  const format = tickFormatter(ticks, crowded);

  return {
    position: (value: number) => scale(value),
    ticks: ticks.map((value) => ({ value, label: format(value) })),
  };
};

// Gap: MUI puts its HTML legend outside the exported SVG. https://unpkg.com/@mui/x-charts@9.20.0/ChartsLegend/ChartsLegend.js
// Gap: MUI stepAfter draws a path; Chrome exposes individual vertices on polylines, not paths. https://unpkg.com/@mui/x-charts@9.20.0/LineChart/AnimatedLine.js
export const StepLine = ({
  chart,
  widths = DEFAULT_WIDTHS,
}: {
  chart: XYPlot;
  widths?: XYWidths;
}) => {
  const { x, xKind, end, series, xLabel, yLabel } = chart;
  const yTitleWidth = widths.yTitle || 18;
  const yTickWidth = widths.yTick || 32;
  const xTickWidth = widths.xTick || (xKind === "date" ? 64 : 32);
  const yTitleX = EDGE_PAD + yTitleWidth / 2;

  const yAxisLeft = Math.ceil(
    EDGE_PAD + yTitleWidth + LABEL_GAP + yTickWidth + TICK_TEXT_GAP
  );

  const xHalf = Math.ceil(xTickWidth / 2) + 8;
  const right = CHART_WIDTH - Math.max(16, xHalf);
  const left = Math.min(Math.max(yAxisLeft, xHalf), right - MIN_PLOT_WIDTH);
  const keyWidth = 50;
  const columnWidth = 320;

  const columns =
    series.length > 1 && widths.series + keyWidth + LABEL_GAP <= columnWidth
      ? 2
      : 1;

  const top = 26 * Math.ceil(series.length / columns) + 32;
  const bottom = top + 280;
  const tickBaseline = 27;
  const titleBaseline = bottom + tickBaseline + 28;
  const last = end ?? at(x, x.length - 1);

  const { position: horizontal, ticks: xTicks } =
    xKind === "date"
      ? horizontalDateAxis(at(x, 0), last, left, right, widths.xTick)
      : horizontalNumberAxis(at(x, 0), last, left, right, widths.xTick);

  const values = series.flatMap((line) => line.values);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const allZero = min === 0 && max === 0;
  const padding = (max - min || Math.abs(max) || 1) * 0.04;

  let lower = min - padding;
  let upper = max + padding;

  if (allZero) {
    lower = -1;
    upper = 1;
  } else {
    if (min >= 0 && max > 0) {
      lower = Math.max(0, lower);
    }

    if (max <= 0 && min < 0) {
      upper = Math.min(0, upper);
    }
  }

  const vertical = scaleLinear([lower, upper], [bottom, top]).nice(6);

  const yTicks = vertical.ticks(6);
  const formatY = tickFormatter(yTicks, false);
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
              transform={`translate(${yTitleX},${(top + bottom) / 2}) rotate(-90)`}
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
            {xTicks.map(({ value, label }) => (
              <g
                key={value}
                transform={`translate(${horizontal(value)},${bottom})`}
              >
                <line data-axis="tick" y2={5} stroke={themes.light.ink} />
                <text data-tick="x" y={tickBaseline} textAnchor="middle">
                  {label}
                </text>
              </g>
            ))}
            {yTicks.map((value) => (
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
                  {formatY(value)}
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
