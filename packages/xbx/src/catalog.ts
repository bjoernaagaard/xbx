import { defineCatalog, StaticEvalError } from "@json-render/core";
import { schema } from "@json-render/react/schema";
import { BigDecimal, Option, Schema } from "effect";
import { z } from "zod";

import { cellText, visibleLabel } from "./result.ts";
import type { QueryResult } from "./result.ts";

export const View = Schema.Struct({
  sha256: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u)),
  element: Schema.Struct({
    type: Schema.String,
    props: Schema.Record(
      Schema.String,
      Schema.Union([Schema.String, Schema.Array(Schema.String)])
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

export const axisUnit = (name: string) =>
  /\((?<unit>(?:[^()]|\([^()]*\))+)\)$/u
    .exec(visibleLabel(name))
    ?.groups?.["unit"]?.trim() ?? "";

const quantitative = (result: QueryResult, measures: string[]) => {
  const coordinates = new Map(
    result.columns.flatMap(({ name, measure }, index) => {
      if (!measure || result.rows.length < 2 || result.coverage === "partial") {
        return [];
      }

      const parsed: { exact: BigDecimal.BigDecimal; numeric: number }[] = [];

      for (const row of result.rows) {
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
          return [];
        }

        parsed.push({ exact: exact.value, numeric });
      }

      return [[name, parsed] as const];
    })
  );

  const xField = z.enum([...coordinates.keys()], {
    error:
      "Choose a numeric coordinate with at least two rows in strictly increasing order.",
  });

  const series = z.array(z.enum(measures)).min(1).max(4).optional();

  const props = z
    .strictObject({
      x: xField,
      xEnd: xField.optional(),
      line: series,
      step: series,
    })
    .refine(({ x, xEnd, line = [], step = [] }) => {
      const names = [x, ...line, ...step];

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
      ({ line = [], step = [] }) =>
        new Set([...line, ...step].map(axisUnit)).size <= 1,
      "Use the same unit suffix (unit) for every y measure."
    )
    .refine(({ x, xEnd, line }) => {
      if (xEnd === undefined) {
        return true;
      }

      const starts = coordinates.get(x);

      return (
        line === undefined &&
        axisUnit(x) === axisUnit(xEnd) &&
        coordinates.get(xEnd)?.every((end, i) => {
          const start = starts?.[i];
          const next = starts?.[i + 1];

          return (
            start !== undefined &&
            BigDecimal.isGreaterThan(end.exact, start.exact) &&
            end.numeric > start.numeric &&
            (next === undefined || BigDecimal.equals(end.exact, next.exact))
          );
        }) === true
      );
    }, "For xEnd, use steps only and contiguous, positive-width intervals in the same unit.");

  return {
    props,
    description:
      "Numeric x in strictly increasing row order. Choose one to four distinct y fields in the same unit: line joins points, step holds each value until the next x. For steps only, xEnd binds contiguous interval ends. Include units in field names, e.g. Time (s), Actual (V), Target (V). Confirm units upstream.",
    available:
      coordinates.size > 0 && new Set(measures.map(visibleLabel)).size > 1,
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
