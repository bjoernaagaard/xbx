import { defineCatalog, StaticEvalError } from "@json-render/core";
import { schema } from "@json-render/react/schema";
import { Schema } from "effect";
import { z } from "zod";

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
