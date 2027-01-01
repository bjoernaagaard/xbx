import { Schema } from "effect";

export const CATEGORY = "State";
export const CAPACITY = "Installed Capacity (MW)";
export const GENERATION = "Generation (GWh)";

export const Rows = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      [CAPACITY]: Schema.Finite,
      [CATEGORY]: Schema.String,
      [GENERATION]: Schema.Finite,
    })
  )
);
