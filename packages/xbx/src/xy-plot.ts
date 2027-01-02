import { getUnsafe as at } from "effect/Array";

import { axisUnit, legendName } from "./catalog.ts";
import { axisLabel, parseIsoDate } from "./result.ts";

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

export const xyPlot = (
  headers: readonly string[],
  rows: readonly (readonly string[])[],
  {
    intervals,
    linearCount,
    yLabel: quantity,
    bandLabel,
  }: {
    intervals: boolean;
    linearCount: number;
    yLabel?: string | undefined;
    bandLabel?: string | undefined;
  }
) => {
  const numericColumn = (index: number) =>
    rows.map((row) => Number(at(row, index)));

  const firstX = at(at(rows, 0), 0);
  const xKind = parseIsoDate(firstX) === null ? "number" : "date";

  const parseX = (raw: string) =>
    xKind === "date" ? (parseIsoDate(raw) ?? Number.NaN) : Number(raw);

  const offset = intervals ? 2 : 1;

  const fields = headers.slice(
    offset,
    bandLabel === undefined ? undefined : -2
  );

  const unit = axisUnit(at(fields, 0));
  const sharedUnit = quantity === undefined ? "" : unit;

  const band =
    bandLabel === undefined
      ? undefined
      : {
          label: legendName(bandLabel, sharedUnit),
          lower: numericColumn(headers.length - 2),
          upper: numericColumn(headers.length - 1),
          step: linearCount === 0,
        };

  const xLabel = intervals
    ? intervalLabel(at(headers, 0), at(headers, 1))
    : axisLabel(at(headers, 0));

  let yLabel = unit || "Value";

  if (quantity !== undefined) {
    yLabel = axisLabel(quantity);

    if (unit && axisUnit(yLabel) !== unit) {
      yLabel += ` (${unit})`;
    }
  }

  const series = fields.map((field, i) => ({
    label: legendName(field, sharedUnit),
    step: i >= linearCount,
    values: numericColumn(i + offset),
  }));

  const lastEndRaw = intervals ? at(at(rows, rows.length - 1), 1) : undefined;

  return {
    kind: "xy" as const,
    xKind,
    hasQuantity: quantity !== undefined,
    xLabel,
    yLabel,
    x: rows.map((row) => parseX(at(row, 0))),
    end: lastEndRaw === undefined ? undefined : parseX(lastEndRaw),
    series,
    band,
  };
};

export type XYPlot = ReturnType<typeof xyPlot>;
