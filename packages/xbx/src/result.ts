import { Array, BigDecimal, Option, Predicate, Schema } from "effect";

const RawNumber = Schema.declare(JSON.isRawJSON);

const Scalar = Schema.Union([
  Schema.String,
  Schema.Boolean,
  Schema.Null,
  RawNumber,
]);

const isRecords = Schema.is(Schema.Array(Schema.Record(Schema.String, Scalar)));

const isTable = Schema.is(
  Schema.Struct({
    columns: Schema.Array(
      Schema.Struct({ name: Schema.String, type: Schema.String })
    ),
    count: RawNumber,
    dataset: Schema.Array(Schema.Array(Scalar)),
    hasMore: Schema.optionalKey(Schema.Boolean),
    next: Schema.optionalKey(Schema.Unknown),
    nextPage: Schema.optionalKey(Schema.Unknown),
    nextPageToken: Schema.optionalKey(Schema.Unknown),
  })
);

export type Cell = typeof Scalar.Type;

type Kind = "boolean" | "null" | "number" | "string";

export interface Column {
  readonly name: string;
  readonly declaredType?: string;
  readonly kinds: readonly Kind[];
  readonly nullCount: number;
  readonly category: boolean;
  readonly measure: boolean;
  readonly unit: boolean;
}

export interface QueryResult {
  readonly columns: readonly Column[];
  readonly rows: readonly (readonly Cell[])[];
  readonly coverage: "partial" | "unknown";
  readonly totalCount?: number;
}

const parse = Schema.decodeOption(
  Schema.fromJsonString(Schema.Unknown, {
    reviver(_key, value: Schema.Json, context) {
      if (!Predicate.isNumber(value)) {
        return value;
      }

      if (context?.source === undefined) {
        throw new Error("Missing numeric source token.");
      }

      return JSON.rawJSON(context.source);
    },
  })
);

const decodeText = (bytes: Uint8Array) => {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("Supply the result as UTF-8 encoded JSON.");
  }
};

export const cellText = (cell: Cell) => {
  if (cell === null) {
    return "NULL";
  }

  return JSON.isRawJSON(cell) ? cell.rawJSON : String(cell);
};

export const axisLabel = (text: string) => text.trim().replaceAll(/\s+/gu, " ");

export const visibleLabel = (text: string) =>
  axisLabel(
    text.replaceAll(/\p{Default_Ignorable_Code_Point}/gu, "")
  ).normalize();

export const parseIsoDate = (text: string) => {
  const match = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/u.exec(text);

  if (!match?.groups) {
    return null;
  }

  const year = Number(match.groups["year"]);
  const month = Number(match.groups["month"]);
  const day = Number(match.groups["day"]);
  const check = new Date(0);
  check.setUTCFullYear(year, month - 1, day);
  check.setUTCHours(0, 0, 0, 0);

  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }

  return check.getTime();
};

const maxMagnitude = BigDecimal.fromNumberUnsafe(Number.MAX_SAFE_INTEGER);

const isPlottable = (cell: typeof RawNumber.Type) => {
  const value = BigDecimal.fromString(cell.rawJSON);

  if (Option.isNone(value)) {
    return false;
  }

  const coordinate = Number(cell.rawJSON);

  return (
    Number.isFinite(coordinate) &&
    (coordinate !== 0 || BigDecimal.isZero(value.value)) &&
    BigDecimal.isLessThanOrEqualTo(BigDecimal.abs(value.value), maxMagnitude)
  );
};

const columnFacts = (
  rows: QueryResult["rows"],
  index: number,
  name: string
) => {
  const kinds = new Set<Kind>();
  const labels = new Set<string>();
  let nullCount = 0;
  let measure = rows.length > 0;
  let blank = false;

  for (const row of rows) {
    const cell = Array.getUnsafe(row, index);

    if (cell === null) {
      nullCount += 1;
      kinds.add("null");
      measure = false;
      continue;
    }

    if (JSON.isRawJSON(cell)) {
      kinds.add("number");
      measure &&= isPlottable(cell);
    } else {
      kinds.add(Predicate.isString(cell) ? "string" : "boolean");
      measure = false;
    }

    const label = visibleLabel(cellText(cell));
    labels.add(label);
    blank ||= label === "";
  }

  const labelled = rows.length > 0 && !blank && nullCount === 0;

  return {
    category: labelled && labels.size === rows.length,
    kinds: [...kinds],
    measure,
    name,
    nullCount,
    unit:
      labelled &&
      kinds.has("string") &&
      rows.every((row) => row[index] === rows[0]?.[index]),
  };
};

const fromRecords = (records: readonly Readonly<Record<string, Cell>>[]) => {
  const names = Object.keys(records[0] ?? {});

  if (names.some((name) => visibleLabel(name) === "")) {
    throw new Error("Supply nonblank column names.");
  }

  const rows = records.map((record) => {
    if (JSON.isRawJSON(record) || Object.keys(record).length !== names.length) {
      throw new Error("Supply flat records with the same keys in every row.");
    }

    return names.map((name) => {
      const cell = record[name];

      if (!Object.hasOwn(record, name) || cell === undefined) {
        throw new Error("Supply flat records with the same keys in every row.");
      }

      return cell;
    });
  });

  return {
    columns: names.map((name, index) => columnFacts(rows, index, name)),
    coverage: "unknown",
    rows,
  } satisfies QueryResult;
};

const totalRows = (count: typeof RawNumber.Type) => {
  const total = Number(count.rawJSON);
  const exact = BigDecimal.fromString(count.rawJSON);

  if (
    !Number.isSafeInteger(total) ||
    total < 0 ||
    Option.isNone(exact) ||
    !BigDecimal.equals(exact.value, BigDecimal.fromNumberUnsafe(total))
  ) {
    throw new Error("Supply count as a safe nonnegative integer.");
  }

  return total;
};

export const decodeResult: (bytes: Uint8Array) => QueryResult = (bytes) => {
  const text = decodeText(bytes);

  if (!text.trim()) {
    throw new Error("Empty input. Supply a JSON result, or [] for no rows.");
  }

  const parsed = parse(text);

  if (Option.isNone(parsed)) {
    throw new Error(
      "Supply one valid JSON result with original numeric tokens."
    );
  }

  const input = parsed.value;

  if (isRecords(input)) {
    return fromRecords(input);
  }

  if (Predicate.hasProperty(input, "error") && Boolean(input.error)) {
    throw new Error(
      "The producer returned an error. Check the query before inspecting its result."
    );
  }

  if (!isTable(input)) {
    throw new Error(
      "Supply flat JSON records or typed columns, dataset and numeric count with scalar cells."
    );
  }

  const { columns, dataset: rows } = input;

  if (
    new Set(columns.map(({ name }) => name)).size !== columns.length ||
    columns.some(({ name, type }) => !(visibleLabel(name) && type.trim()))
  ) {
    throw new Error("Supply unique, nonblank column names and nonblank types.");
  }

  if (rows.some((row) => row.length !== columns.length)) {
    throw new Error("Each row must match the declared column width.");
  }

  const totalCount = totalRows(input.count);

  if (totalCount < rows.length) {
    throw new Error(
      "The reported count is smaller than the received row count."
    );
  }

  return {
    columns: columns.map(({ name, type }, index) => ({
      ...columnFacts(rows, index, name),
      declaredType: type,
    })),
    coverage:
      totalCount > rows.length ||
      input.hasMore === true ||
      Boolean(input.next) ||
      Boolean(input.nextPage) ||
      Boolean(input.nextPageToken)
        ? "partial"
        : "unknown",
    rows,
    totalCount,
  };
};
