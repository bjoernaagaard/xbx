import { expect, test } from "bun:test";

import { cellText, decodeResult } from "./result.ts";

const decode = (text: string) => decodeResult(new TextEncoder().encode(text));

const page = (count: string, metadata = "") =>
  `{"columns":[{"name":"x","type":"DOUBLE"}],"dataset":[[0],[1]],"count":${count}${metadata}}`;

test("record rows line up by name, and match the exact tokens of a positional result", () => {
  const records = decode(`[
    {"id":"001","ts":"2026-12-30T04:15:00Z","value":-20.0700000000000002,"ok":true},
    {"ok":false,"ts":null,"id":"002","value":3733.08823529411756}
  ]`);

  const table = decode(`{
    "columns":[{"name":"id","type":"STRING"},{"name":"ts","type":"TIMESTAMP"},
               {"name":"value","type":"DOUBLE"},{"name":"ok","type":"BOOLEAN"}],
    "dataset":[["001","2026-12-30T04:15:00Z",-20.0700000000000002,true],
               ["002",null,3733.08823529411756,false]],
    "count":2,"query":"not for display"
  }`);

  expect(records.rows).toEqual(table.rows);
  expect(records.rows.map((row) => row.map(cellText))).toEqual([
    ["001", "2026-12-30T04:15:00Z", "-20.0700000000000002", "true"],
    ["002", "NULL", "3733.08823529411756", "false"],
  ]);
  expect(JSON.stringify(table)).not.toContain("not for display");
  expect(table.columns[1]).toMatchObject({
    category: false,
    declaredType: "TIMESTAMP",
    kinds: ["string", "null"],
    nullCount: 1,
    unit: false,
  });
  expect(records.columns[0]).toMatchObject({ category: true, measure: false });
  expect(records.columns[2]).toMatchObject({ category: true, measure: true });
  expect(records.columns[3]).toMatchObject({
    kinds: ["boolean"],
    measure: false,
  });
});

test("eligibility uses displayed labels and observed values, not the field name or declared type", () => {
  const { columns } = decode(`[
    {"region":"west","uom":"EUR","scale":"kg","empty":"  ","key":1,"value":2},
    {"region":"west","uom":"GBP","scale":"kg","empty":"a","key":"1","value":null}
  ]`);

  expect(
    columns.filter((column) => column.category).map((column) => column.name)
  ).toEqual(["uom"]);
  expect(
    columns.filter((column) => column.unit).map((column) => column.name)
  ).toEqual(["region", "scale"]);
  expect(columns.some((column) => column.measure)).toBeFalse();
  expect(decode(page("2").replace("[0]", '["0"]')).columns[0]).toMatchObject({
    declaredType: "DOUBLE",
    kinds: ["string", "number"],
    measure: false,
  });
});

test.each([
  ["459960530011025223", false],
  ["9007199254740991.00001", false],
  ["-9007199254740991.00001", false],
  ["9007199254740991", true],
  ["-0", true],
  ["1.200E+03", true],
  ["5e-324", true],
  ["1e-500", false],
  ["1e400", false],
  ["0e9999999999999999999999", false],
] as const)(
  "keeps %s verbatim while checking coordinate eligibility",
  (token, measure) => {
    const { rows, columns } = decode(`[{"x":${token}}]`);

    expect(JSON.stringify(rows)).toBe(`[[${token}]]`);
    expect(columns[0]).toMatchObject({
      category: true,
      kinds: ["number"],
      measure,
    });
  }
);

test("labels distinct only in source whitespace are not distinct in SVG", () => {
  const { columns, rows } = decode('[{"area":"a  b"},{"area":"a b"}]');
  expect(columns[0]).toMatchObject({ category: false, unit: false });
  expect(rows).toEqual([["a  b"], ["a b"]]);
});

test("invisible characters cannot supply a missing or distinct label", () => {
  const { columns } = decode(
    '[{"area":"B","unit":"\u200B"},{"area":"B\u200B","unit":"\u200B"}]'
  );

  expect(columns.map(({ category, unit }) => [category, unit])).toEqual([
    [false, false],
    [false, false],
  ]);
});

test("empty results keep available headers but offer no roles", () => {
  expect(decode("[]")).toEqual({ columns: [], coverage: "unknown", rows: [] });

  const empty = decode(
    `{"columns":[{"name":"n","type":"LONG"}],"dataset":[],"count":0}`
  );

  expect(empty.columns).toEqual([
    {
      category: false,
      declaredType: "LONG",
      kinds: [],
      measure: false,
      name: "n",
      nullCount: 0,
      unit: false,
    },
  ]);
});

test("a matching count proves no completeness, but larger counts and next pages prove partial coverage", () => {
  expect(decode(page("2.00"))).toMatchObject({
    coverage: "unknown",
    totalCount: 2,
  });
  expect(decode(page("3"))).toMatchObject({
    coverage: "partial",
    totalCount: 3,
  });
  expect(decode(page("2", ',"next":"cursor"')).coverage).toBe("partial");
  expect(decode(page("2", ',"nextPage":2')).coverage).toBe("partial");
  expect(decode(page("2", ',"hasMore":true')).coverage).toBe("partial");
  expect(decode(page("2", ',"nextPageToken":"cursor"')).coverage).toBe(
    "partial"
  );
  expect(decode(page("2", ',"next":null')).coverage).toBe("unknown");
});

test.each(["1", "-1", "2.0000000000000001", "9007199254740992", '"2"', "null"])(
  "rejects inconsistent, unsafe or nonnumeric count %s",
  (count) => {
    expect(() => decode(page(count))).toThrow("count");
  }
);

test.each([
  "",
  "  ",
  "[1]",
  "[null]",
  "[[]]",
  "{}",
  '{"x":1}\n{"x":2}',
  '[{"x":null},{}]',
  '[{" ":1}]',
  '[{"x":1},{"y":1}]',
  '[{"x":[1]}]',
  '[{"x":{"rawJSON":"1"}}]',
  '{"columns":[{"name":"x"}],"dataset":[],"count":0}',
  '{"columns":[{"name":"x","type":"T"},{"name":"x","type":"T"}],"dataset":[],"count":0}',
  page("2").replace("[0]", "[]"),
  page("2").replace("[0]", "[1,2]"),
])("rejects malformed or ambiguous result %s", (text) => {
  expect(() => decode(text)).toThrow();
});

test("invalid UTF-8 is not replaced with a different label", () => {
  const broken = new Uint8Array([91, 123, 34, 255, 34, 58, 49, 125, 93]);

  expect(() => decodeResult(broken)).toThrow(/UTF-8/u);
});

test.each([
  ["valid JSON", '[{"x":"private"'],
  ["producer", page("2", ',"error":"private"')],
])("%s errors do not echo private data", (message, text) => {
  const run = () => decode(text);

  expect(run).toThrow(message);
  expect(run).not.toThrow("private");
});
