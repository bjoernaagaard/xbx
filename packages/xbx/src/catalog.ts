import { defineCatalog, StaticEvalError } from "@json-render/core";
import { schema } from "@json-render/react/schema";
import { BigDecimal, Option, Predicate, Schema } from "effect";
import { getUnsafe as at } from "effect/Array";
import { z } from "zod";

import { axisLabel, cellText, parseIsoDate, visibleLabel } from "./result.ts";
import type { QueryResult } from "./result.ts";

const Band = Schema.Struct({
  lower: Schema.String,
  upper: Schema.String,
  label: Schema.String,
});

export const bandFields = (band: typeof Band.Type | undefined) =>
  band === undefined ? [] : [band.lower, band.upper];

export const View = Schema.Struct({
  sha256: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u)),
  element: Schema.Struct({
    type: Schema.String,
    props: Schema.Record(
      Schema.String,
      Schema.Union([Schema.String, Schema.Array(Schema.String), Band])
    ),
  }),
});

export type ViewElement = (typeof View.Type)["element"];

export const viewError = (error: Error) => {
  if (
    error instanceof StaticEvalError &&
    error.issue.cause instanceof z.ZodError
  ) {
    return `Invalid field selection. Check the views from xbx inspect.\n${z.prettifyError(error.issue.cause)}`;
  }

  return error;
};

const distinct = (names: string[]) => new Set(names).size === names.length;

const unitSuffix = /\((?<unit>(?:[^()]|\([^()]*\))+)\)$/u;

export const axisUnit = (name: string) =>
  unitSuffix.exec(visibleLabel(name))?.groups?.["unit"]?.trim() ?? "";

export const legendName = (name: string, sharedUnit: string) =>
  sharedUnit && axisUnit(name) === sharedUnit
    ? visibleLabel(name).replace(unitSuffix, "").trim()
    : axisLabel(name);

const label = z
  .string()
  .refine((text) => visibleLabel(text) !== "", "Supply a nonblank label.");

type CoordinateColumn =
  | {
      readonly kind: "number";
      readonly values: readonly {
        readonly exact: BigDecimal.BigDecimal;
        readonly numeric: number;
      }[];
    }
  | {
      readonly kind: "date";
      readonly values: readonly number[];
    };

const parseNumericCoordinate = (rows: QueryResult["rows"], index: number) => {
  const parsed: { exact: BigDecimal.BigDecimal; numeric: number }[] = [];

  for (const row of rows) {
    const raw = cellText(row[index] ?? null);
    const exact = BigDecimal.fromString(raw);
    const numeric = Number(raw);
    const previous = parsed.at(-1);

    if (
      Option.isNone(exact) ||
      !Number.isFinite(numeric) ||
      (previous !== undefined &&
        (!BigDecimal.isGreaterThan(exact.value, previous.exact) ||
          !(numeric > previous.numeric)))
    ) {
      return null;
    }

    parsed.push({ exact: exact.value, numeric });
  }

  return { kind: "number" as const, values: parsed } satisfies CoordinateColumn;
};

const parseDateCoordinate = (rows: QueryResult["rows"], index: number) => {
  const parsed: number[] = [];

  for (const row of rows) {
    const cell = row[index];
    const ms = Predicate.isString(cell) ? parseIsoDate(cell) : null;
    const previous = parsed.at(-1);

    if (ms === null || (previous !== undefined && !(ms > previous))) {
      return null;
    }

    parsed.push(ms);
  }

  return { kind: "date" as const, values: parsed } satisfies CoordinateColumn;
};

const contiguousIntervals = (
  starts: CoordinateColumn,
  ends: CoordinateColumn
) => {
  if (starts.kind !== ends.kind) {
    return false;
  }

  if (starts.kind === "date" && ends.kind === "date") {
    return ends.values.every((end, i) => {
      const start = starts.values[i];
      const next = starts.values[i + 1];

      return (
        start !== undefined &&
        end > start &&
        (next === undefined || end === next)
      );
    });
  }

  if (starts.kind === "number" && ends.kind === "number") {
    return ends.values.every((end, i) => {
      const start = starts.values[i];
      const next = starts.values[i + 1];

      return (
        start !== undefined &&
        BigDecimal.isGreaterThan(end.exact, start.exact) &&
        end.numeric > start.numeric &&
        (next === undefined || BigDecimal.equals(end.exact, next.exact))
      );
    });
  }

  return false;
};

const quantitative = (result: QueryResult, measures: string[]) => {
  const coordinates = new Map<string, CoordinateColumn>();

  if (result.rows.length >= 2 && result.coverage !== "partial") {
    for (const [index, { name, measure, kinds }] of result.columns.entries()) {
      let column: CoordinateColumn | null = null;

      if (measure) {
        column = parseNumericCoordinate(result.rows, index);
      } else if (kinds.length === 1 && kinds[0] === "string") {
        column = parseDateCoordinate(result.rows, index);
      }

      if (column !== null) {
        coordinates.set(name, column);
      }
    }
  }

  const xField = z.enum([...coordinates.keys()], {
    error:
      "Choose a numeric or ISO YYYY-MM-DD date coordinate with at least two rows in strictly increasing order.",
  });

  const yField = z.enum(measures);
  const series = z.array(yField).min(1).max(4).optional();

  const band = z
    .strictObject({ lower: yField, upper: yField, label })
    .refine(({ lower, upper }) => {
      const low = result.columns.findIndex(({ name }) => name === lower);
      const high = result.columns.findIndex(({ name }) => name === upper);

      return result.rows.every((row) =>
        BigDecimal.isLessThanOrEqualTo(
          BigDecimal.fromStringUnsafe(cellText(at(row, low))),
          BigDecimal.fromStringUnsafe(cellText(at(row, high)))
        )
      );
    }, "Band lower must not exceed upper in any row.");

  const props = z
    .strictObject({
      x: xField,
      xEnd: xField.optional(),
      yLabel: label.optional(),
      band: band.optional(),
      line: series,
      step: series,
    })
    .refine(({ x, xEnd, line = [], step = [], band: bounds }) => {
      const names = [x, ...line, ...step, ...bandFields(bounds)];

      if (xEnd !== undefined) {
        names.push(xEnd);
      }

      return distinct(names.map(visibleLabel));
    }, "Select distinct fields with distinguishable labels.")
    .refine(
      ({ line = [], step = [] }) =>
        line.length + step.length >= 1 && line.length + step.length <= 4,
      "Select one to four measures across line and step."
    )
    .refine(
      ({ line = [], step = [], band: bounds }) =>
        new Set([...line, ...step, ...bandFields(bounds)].map(axisUnit)).size <=
        1,
      "Use the same unit suffix (unit) for every y measure."
    )
    .refine(({ yLabel, line = [], step = [], band: bounds }) => {
      const names = [...line, ...step];
      const unit = yLabel === undefined ? "" : axisUnit(names[0] ?? "");

      if (bounds) {
        names.push(bounds.label);
      }

      const labels = names.map((name) => visibleLabel(legendName(name, unit)));

      return !labels.includes("") && distinct(labels);
    }, "Use distinct, nonblank legend names before the unit suffix.")
    .refine(({ x, xEnd, line }) => {
      if (xEnd === undefined) {
        return true;
      }

      const starts = coordinates.get(x);
      const ends = coordinates.get(xEnd);

      return (
        line === undefined &&
        axisUnit(x) === axisUnit(xEnd) &&
        starts !== undefined &&
        ends !== undefined &&
        contiguousIntervals(starts, ends)
      );
    }, "For xEnd, use steps only and contiguous, positive-width intervals in the same unit.");

  const available = [...coordinates.keys()].some((coordinate) =>
    measures.some(
      (measure) => visibleLabel(measure) !== visibleLabel(coordinate)
    )
  );

  return {
    props,
    description:
      "Numeric or ISO YYYY-MM-DD date x in strictly increasing row order. Choose one to four distinct y fields in the same unit: line joins points, step holds each value until the next x. For steps only, xEnd binds contiguous interval ends. Include units in field names, e.g. Time (s), Actual (V), Target (V). Set yLabel to the quantity name alone (e.g. Voltage). The axis adds the shared unit and the legend omits it. Optional band: name lower and upper measures in the same unit (lower <= upper in every row) and one legend label. Bounds are linear with line, stepped with step alone. Confirm units upstream.",
    available,
  };
};

export const bindCatalog = (result: QueryResult) => {
  const available =
    result.coverage !== "partial" && result.rows.length > 0
      ? result.columns
      : [];

  const names = available.map((column) => column.name);

  const fields = (role: "category" | "measure" | "unit") =>
    available.filter((column) => column[role]).map((column) => column.name);

  const categories = fields("category");
  const measures = fields("measure");

  const comparison = z
    .strictObject({
      category: z.enum(categories, {
        error:
          "Choose a field with distinct nonblank labels, or group rows upstream.",
      }),
      measure: z.enum(measures, {
        error: "Choose a numeric field with no missing or unplottable values.",
      }),
      unit: z
        .enum(fields("unit"), {
          error:
            "A bound unit field must contain one nonblank unit across all rows.",
        })
        .optional(),
    })
    .refine(
      ({ category, measure, unit }) =>
        category !== measure && category !== unit,
      "Select distinct fields."
    );

  const table = z.strictObject({
    columns: z
      .array(
        z.enum(names, { error: "Choose a field from the received result." })
      )
      .nonempty()
      .refine(distinct, "Select each column once."),
  });

  return defineCatalog(schema, {
    components: {
      BarComparison: {
        props: comparison,
        description:
          "Select distinct fields. Bind a unit field if applicable, or use a unit-bearing measure alias. Confirm comparable units upstream.",
        available: categories.some((category) =>
          measures.some((measure) => measure !== category)
        ),
      },
      StepLine: quantitative(result, measures),
      DataTable: {
        props: table,
        description: "Select distinct columns in display order.",
        available: names.length > 0,
      },
    },
    actions: {},
  });
};

export type ViewCatalog = ReturnType<typeof bindCatalog>;

export const describeViews = (catalog: ViewCatalog) => {
  const components = new Map(Object.entries(catalog.data.components));

  const views = catalog.componentNames.flatMap((name) => {
    const component = components.get(name);

    if (component?.available !== true) {
      return [];
    }

    const { props, description } = component;

    return [[name, { props: z.toJSONSchema(props), description }] as const];
  });

  return Object.fromEntries(views);
};
