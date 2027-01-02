import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { Predicate, Schema } from "effect";

const work = await mkdtemp(path.join(tmpdir(), "xbx-cli-"));
const bin = path.resolve(import.meta.dir, "../../../node_modules/.bin/xbx");

afterAll(async () => {
  await rm(work, { recursive: true });
});

const invoke = (args: string[], input: string | Uint8Array = "") => {
  const { exitCode, stdout, stderr } = Bun.spawnSync([bin, ...args], {
    cwd: work,
    stdin: Predicate.isString(input) ? new TextEncoder().encode(input) : input,
    timeout: 20_000,
  });

  return { exitCode, stdout: stdout.toString(), stderr: stderr.toString() };
};

const success = (output: ReturnType<typeof invoke>) => {
  expect(output.stderr).toBe("");
  expect(output.exitCode).toBe(0);

  return output.stdout;
};

const fails = (output: ReturnType<typeof invoke>) => {
  expect(output.stdout).toBe("");
  expect(output.stderr).not.toBe("");
  expect(output.exitCode).toBe(1);

  return output.stderr;
};

const table = (columns: string[]) => ({
  type: "DataTable",
  props: { columns },
});

const bars = {
  type: "BarComparison",
  props: { category: "area", measure: "price", unit: "currency" },
};

const signed = `{"columns":[{"name":"area","type":"STRING"},{"name":"price","type":"DOUBLE"},{"name":"currency","type":"SYMBOL"}],"dataset":[["A",-20.0700000000000002,"EUR"],["B",0,"EUR"],["C",39.3,"EUR"]],"count":3,"query":"not for display"}`;
const inspect = (data: string) => invoke(["inspect"], data);

const report = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      sha256: Schema.String,
      receivedRows: Schema.Int,
      coverage: Schema.String,
      views: Schema.Record(Schema.String, Schema.Unknown),
    })
  )
);

const render = async (
  input: string,
  element: Schema.Json,
  sha256 = Bun.SHA256.hash(input, "hex"),
  destination?: string
) => {
  const dir = destination ?? (await mkdtemp(path.join(work, "capture-")));
  const view = path.join(dir, "view.json");
  await Bun.write(view, JSON.stringify({ sha256, element }));
  const output = invoke(["render", view, `--outdir=${dir}`], input);

  return {
    ...output,
    files: await Promise.all(
      ["index.html", "index.png", "light.svg", "dark.svg"].map(
        async (name) => await Bun.file(path.join(dir, name)).exists()
      )
    ),
  };
};

const artifact = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      html: Schema.String,
      png: Schema.String,
      svg: Schema.Struct({ light: Schema.String, dark: Schema.String }),
      checks: Schema.Array(Schema.String),
      minimumWidth: Schema.Int,
      viewport: Schema.Struct({ width: Schema.Int, height: Schema.Int }),
      sha256: Schema.String,
      unverified: Schema.Array(Schema.String),
    })
  )
);

const readSvgs = async (svg: ReturnType<typeof artifact>["svg"]) =>
  await Promise.all(
    Object.values(svg).map(async (file) => await Bun.file(file).text())
  );

const delivered = async (
  input: string,
  run: Awaited<ReturnType<typeof render>>
) => {
  const output = artifact(success(run));

  expect(output.sha256).toBe(Bun.SHA256.hash(input, "hex"));
  expect(output.unverified.length).toBeGreaterThan(0);

  const png = await new Bun.Image(
    await Bun.file(output.png).bytes()
  ).metadata();

  expect(png).toMatchObject(output.viewport);
  const html = await Bun.file(output.html).text();
  expect(html).not.toContain("<script");

  return html;
};

const invalidElements = [
  { ...bars, visible: false },
  { ...bars, children: [] },
  { ...bars, props: { ...bars.props, measure: { $state: "/price" } } },
  { ...bars, props: { ...bars.props, values: ["1"] } },
  { ...bars, props: { ...bars.props, category: "price" } },
  { type: "Other", props: {} },
  table([]),
  table(["price", "price"]),
  table(["missing"]),
];

const full = "[]".padEnd(1_048_576);
const partial = signed.replace('"count":3', '"count":4');

const multiline = signed
  .replace('"A"', '"Oslo\\r\\nNorway"')
  .replace('"B"', '"Copenhagen\\nDenmark"');

const zeros = signed.replace("-20.0700000000000002", "-0").replace("39.3", "0");

const longLabels = signed
  .replaceAll('"price"', `"price ${"averaged over all hours ".repeat(4)}"`)
  .replace('"A"', '"N-1 secure redispatch, one line opened"')
  .replace("39.3", "876543210");

const crowdedTicks = signed
  .replace('"A"', '"Average hourly sales in the preceding month"')
  .replace("-20.0700000000000002", "-400000000")
  .replace("39.3", "400000000");

const unbrokenName =
  "mean_absolute_percentage_error_relative_to_baseline_estimate";

const shortBar = signed
  .replace("-20.0700000000000002", "1")
  .replace("39.3", "350");

const records = `[{"id":"001","n":459960530011025223,"label":"<script>break()</script>","private":"secret"},{"id":"002","n":3733.08823529411756,"label":null,"private":"secret"}]`;

const readings = `[{"Time (s)":0,"End (s)":1,"Reading (V)":81.0000000000000002,"Limit (V)":80,"Note":"a"},
{"Time (s)":1,"End (s)":4,"Reading (V)":79,"Limit (V)":80,"Note":"b"},
{"Time (s)":4,"End (s)":6,"Reading (V)":83,"Limit (V)":84,"Note":"c"}]`;

const mixed = { x: "Time (s)", line: ["Reading (V)"], step: ["Limit (V)"] };

const intervals = {
  x: mixed.x,
  xEnd: "End (s)",
  step: ["Reading (V)", "Limit (V)"],
};

const annualSeries = [
  "Average voltage at the first receiving terminal (V)",
  "Nominal voltage at the second sending terminal (V)",
];

const years = JSON.stringify(
  Array.from({ length: 36 }, (_, i) => ({
    Year: 1990 + i,
    ...Object.fromEntries(annualSeries.map((name, j) => [name, i * 1.3 + j])),
  }))
);

const calendarSeries = JSON.stringify([
  {
    "Delivery date": "2027-01-01",
    "Period end": "2027-04-01",
    "Forward (EUR/MWh)": 96,
    "Quote (EUR/MWh)": 95,
  },
  {
    "Delivery date": "2027-04-01",
    "Period end": "2027-07-01",
    "Forward (EUR/MWh)": 58,
    "Quote (EUR/MWh)": 60,
  },
  {
    "Delivery date": "2027-07-01",
    "Period end": "2027-10-01",
    "Forward (EUR/MWh)": 66,
    "Quote (EUR/MWh)": 68,
  },
  {
    "Delivery date": "2027-10-01",
    "Period end": "2028-01-01",
    "Forward (EUR/MWh)": 90,
    "Quote (EUR/MWh)": 88,
  },
]);

const invalidDate = calendarSeries.replace(
  '"Delivery date":"2027-04-01"',
  '"Delivery date":"2027-02-30"'
);

const namedIntervals = JSON.stringify([
  { "Volume from (MW)": 0, "Volume to (MW)": 5, "Offer (EUR/MWh)": 69 },
  { "Volume from (MW)": 5, "Volume to (MW)": 10, "Offer (EUR/MWh)": 83 },
]);

const xyZero = JSON.stringify([
  { "Time (s)": 0, "Level (V)": 0 },
  { "Time (s)": 4, "Level (V)": 0 },
]);

const nestedUnits = JSON.stringify([
  {
    "Start (kJ/(kg K))": 0,
    "End (W/(m2 K))": 1,
    "Transfer (W/(m2 K))": 12,
    "Specific heat (J/(kg K))": 4,
  },
  {
    "Start (kJ/(kg K))": 1,
    "End (W/(m2 K))": 2,
    "Transfer (W/(m2 K))": 18,
    "Specific heat (J/(kg K))": 5,
  },
]);

const xyRanges = [
  [
    JSON.stringify([
      { "Time (h)": 0, "Cost (EUR/MWh)": 0 },
      { "Time (h)": 10, "Cost (EUR/MWh)": 10_000 },
    ]),
    { x: "Time (h)", line: ["Cost (EUR/MWh)"] },
  ],
  [
    JSON.stringify([
      { "Time (h)": 0, "Cost (EUR/MWh)": -50_000 },
      { "Time (h)": 10, "Cost (EUR/MWh)": 0 },
    ]),
    { x: "Time (h)", line: ["Cost (EUR/MWh)"] },
  ],
  [
    JSON.stringify([
      { Fraction: 1 / 3, "Value (V)": 10 },
      { Fraction: 0.5, "Value (V)": 25 },
      { Fraction: 2 / 3, "Value (V)": 18 },
    ]),
    { x: "Fraction", line: ["Value (V)"] },
  ],
  [
    JSON.stringify(
      Array.from({ length: 12 }, (_, i) => ({
        "Hour (h)": (i * 5) / 60,
        "Rate (1/s)": (i + 1) * 1e-7,
      }))
    ),
    { x: "Hour (h)", line: ["Rate (1/s)"] },
  ],
  [
    JSON.stringify(
      Array.from({ length: 6 }, (_, i) => ({
        "Timestamp (s)": 1_704_067_200 + i * 0.002,
        "Price (EUR/MWh)": 50 + i,
      }))
    ),
    { x: "Timestamp (s)", line: ["Price (EUR/MWh)"] },
  ],
] as const;

const subUlpGap =
  '[{"Start (s)":1704067100,"End (s)":1704067200,"Level (V)":1},{"Start (s)":1704067200.0000001,"End (s)":1704067300,"Level (V)":2}]';

const decimalGap =
  '[{"Start (s)":0,"End (s)":0.3,"Level (V)":1},{"Start (s)":0.30000000000000001,"End (s)":1,"Level (V)":2}]';

const mixedDateNumber = JSON.stringify([
  { Start: "2027-01-01", End: 1, "Level (V)": 10 },
  { Start: "2027-04-01", End: 2, "Level (V)": 20 },
]);

const forecast = `[{"Day":1,"End":2,"Forecast (V)":3,"Low (V)":-40.0000000000000002,"High (V)":50},
{"Day":2,"End":4,"Forecast (V)":4,"Low (V)":4,"High (V)":4}]`;

const band = {
  lower: "Low (V)",
  upper: "High (V)",
  label: "90% prediction interval",
};

const prediction = {
  x: "Day",
  yLabel: "Voltage",
  line: ["Forecast (V)"],
  band,
};

const invalidLines = [
  [forecast.replace('"Low (V)":4', '"Low (V)":4.0000000000000001'), prediction],
  [forecast.replace('"High (V)":50', '"High (V)":1e400'), prediction],
  [forecast.replace('"Low (V)":4', '"Low (V)":null'), prediction],
  [forecast, { ...prediction, band: { ...band, lower: "End" } }],
  [forecast, { ...prediction, band: { ...band, label: "Forecast" } }],
  [forecast, { ...prediction, band: { ...band, lower: band.upper } }],
  [readings, { x: mixed.x }],
  [readings, { ...mixed, yLabel: "  \u200B" }],
  [readings, { ...mixed, step: mixed.line }],
  [readings, { ...mixed, step: ["End (s)"] }],
  [readings, { ...mixed, x: "Note" }],
  [readings.replace('"Time (s)":1', '"Time (s)":0'), mixed],
  [readings.replace('"End (s)":1', '"End (s)":2'), intervals],
  [readings.replace('"End (s)":4', '"End (s)":3'), intervals],
  [readings.replace('"Limit (V)":80', '"Limit (V)":null'), mixed],
  [subUlpGap, { x: "Start (s)", xEnd: "End (s)", step: ["Level (V)"] }],
  [decimalGap, { x: "Start (s)", xEnd: "End (s)", step: ["Level (V)"] }],
  [invalidDate, { x: "Delivery date", line: ["Forward (EUR/MWh)"] }],
  [mixedDateNumber, { x: "Start", xEnd: "End", step: ["Level (V)"] }],
  [
    nestedUnits,
    {
      x: "Start (kJ/(kg K))",
      line: ["Transfer (W/(m2 K))", "Specific heat (J/(kg K))"],
    },
  ],
  [
    nestedUnits,
    {
      x: "Start (kJ/(kg K))",
      xEnd: "End (W/(m2 K))",
      step: ["Transfer (W/(m2 K))"],
    },
  ],
] as const;

const runCommands = async () => {
  const inspection = inspect(signed);
  const { sha256 } = report(inspection.stdout);
  const dir = await mkdtemp(path.join(work, "existing-"));
  const existing = path.join(dir, "dark.svg");
  await Bun.write(existing, "keep");

  return {
    years: await render(years, {
      type: "StepLine",
      props: { x: "Year", line: annualSeries },
    }),
    negative: await render(
      readings.replace('"Time (s)":0', '"Time (s)":-10.25'),
      { type: "StepLine", props: mixed }
    ),
    xy: inspect(readings),
    forecast: await render(forecast, { type: "StepLine", props: prediction }),
    missingUpper: await render(forecast, {
      type: "StepLine",
      props: { ...prediction, band: { lower: band.lower, label: band.label } },
    }),
    heldForecast: await render(forecast, {
      type: "StepLine",
      props: { x: "Day", xEnd: "End", step: prediction.line, band },
    }),
    longYLabel: await render(readings, {
      type: "StepLine",
      props: {
        x: mixed.x,
        line: mixed.line,
        yLabel: "Voltage measured at the receiving terminal",
      },
    }),
    labelled: await render(readings, {
      type: "StepLine",
      props: { ...mixed, yLabel: "Voltage" },
    }),
    lines: await render(readings, { type: "StepLine", props: mixed }),
    intervals: await render(readings, { type: "StepLine", props: intervals }),
    calendarLine: await render(calendarSeries, {
      type: "StepLine",
      props: {
        x: "Delivery date",
        line: ["Forward (EUR/MWh)"],
        step: ["Quote (EUR/MWh)"],
      },
    }),
    calendarIntervals: await render(calendarSeries, {
      type: "StepLine",
      props: {
        x: "Delivery date",
        xEnd: "Period end",
        step: ["Quote (EUR/MWh)"],
      },
    }),
    namedIntervals: await render(namedIntervals, {
      type: "StepLine",
      props: {
        x: "Volume from (MW)",
        xEnd: "Volume to (MW)",
        step: ["Offer (EUR/MWh)"],
      },
    }),
    xyZero: await render(xyZero, {
      type: "StepLine",
      props: { x: "Time (s)", line: ["Level (V)"] },
    }),
    nestedUnit: await render(nestedUnits, {
      type: "StepLine",
      props: { x: "Start (kJ/(kg K))", line: ["Transfer (W/(m2 K))"] },
    }),
    xyRanges: await Promise.all(
      xyRanges.map(
        async ([input, props]) =>
          await render(input, { type: "StepLine", props })
      )
    ),
    invalidLines: await Promise.all(
      invalidLines.map(
        async ([input, props]) =>
          await render(input, { type: "StepLine", props })
      )
    ),
    help: invoke(["-h"]),
    renderHelp: invoke(["render", "--help"]),
    version: invoke(["--version"]),
    shortVersion: invoke(["-v"]),
    invalidArgs: [
      ["other"],
      ["render"],
      ["inspect", "--wizard"],
      ["render", "--outdir=a", "--outdir=b"],
    ].map((args) => invoke(args)),
    full: inspect(full),
    overflow: inspect(`${full} `),
    invalidBytes: invoke(["inspect"], new Uint8Array([91, 34, 255, 34, 93])),
    empty: inspect(""),
    inspection,
    partial: inspect(partial),
    changed: await render(`${signed}\n`, bars, sha256),
    paged: await render(partial, bars),
    forbidden: await Promise.all(
      invalidElements.map(async (element) => await render(signed, element))
    ),
    mixed: await render(signed.replace('"EUR"', '"GBP"'), bars),
    duplicate: await render(signed.replace('"B"', '"A"'), bars),
    clipped: await render(signed.replace('"B"', `"${"W".repeat(90)}"`), bars),
    invisible: await render(signed.replace("39.3", "0.0000001"), bars),
    chart: await render(signed, bars, sha256),
    collision: await render(signed, bars, sha256, dir),
    existing,
    multiline: await render(multiline, bars),
    zeros: await render(zeros, bars),
    longLabels: await render(
      longLabels.replace("-20.0700000000000002", "4e8"),
      {
        ...bars,
        props: {
          ...bars.props,
          measure: `price ${"averaged over all hours ".repeat(4)}`,
        },
      }
    ),
    crowdedTicks: await render(crowdedTicks, bars),
    shortBar: await render(shortBar, bars),
    unbrokenCaption: await render(
      signed.replaceAll('"price"', `"${unbrokenName}"`),
      { ...bars, props: { ...bars.props, measure: unbrokenName } }
    ),
    extreme: await render(
      signed.replace("-20.0700000000000002", "-9e15").replace("39.3", "-3e15"),
      bars
    ),
    table: await render(
      records,
      table(["label", "id", "n"]),
      report(inspect(records).stdout).sha256
    ),
  };
};

let runs: Awaited<ReturnType<typeof runCommands>>;

beforeAll(async () => {
  runs = await runCommands();
}, 60_000);

test("the installed binary separates CLI help from diagnostics", () => {
  expect(success(runs.help)).toContain("inspect");
  expect(success(runs.renderHelp)).toContain("--outdir");
  expect(success(runs.version)).toBe(success(runs.shortVersion));

  for (const output of runs.invalidArgs) {
    fails(output);
  }
});

test("stdin is finite UTF-8 JSON, never a silently accepted prefix", () => {
  expect(report(success(runs.full))).toEqual({
    sha256: Bun.SHA256.hash(full, "hex"),
    receivedRows: 0,
    coverage: "unknown",
    views: {},
  });
  expect(fails(runs.overflow)).toContain("1 MiB");
  fails(runs.invalidBytes);
  fails(runs.empty);
});

test("inspection exposes field choices, not query text or rows; changing whitespace invalidates a view", () => {
  const text = success(runs.inspection);
  expect(text).not.toContain("not for display");
  expect(text).not.toContain("EUR");
  expect(report(text).views).toMatchObject({
    BarComparison: {
      props: {
        properties: {
          unit: { enum: ["currency"] },
          measure: { enum: ["price"] },
        },
      },
    },
    DataTable: {},
  });
  expect(fails(runs.changed)).toContain("SHA-256");
  expect(report(success(runs.partial))).toMatchObject({
    coverage: "partial",
    views: {},
  });
  expect(fails(runs.paged)).toContain("Partial");
});

test("a proposal selects fields and labels, never expressions, data or layout", () => {
  expect(runs.mixed.stderr).toContain("unit");
  expect(runs.duplicate.stderr).toContain("category");

  for (const output of [...runs.forbidden, runs.mixed, runs.duplicate]) {
    fails(output);
    expect(output.files).toEqual([false, false, false, false]);
  }
});

test("signed and all-zero charts have visible units and preserve exact source decimals", async () => {
  const html = await delivered(signed, runs.chart);
  expect(html).toContain("-20.0700000000000002");
  expect(html).toContain("price (EUR) by area");
  expect(html).toContain("3 received rows");
  expect(html).not.toContain("not for display");
  await delivered(zeros, runs.zeros);
  success(runs.extreme);
});

test("both SVGs open independently with the same signed chart, caption and labels", async () => {
  const { svg, checks } = artifact(success(runs.chart));
  expect(checks.join(" ")).toContain("WCAG 2.2");

  await using view = new Bun.WebView({
    backend: { type: "chrome", url: false },
    width: 1100,
    height: 800,
  });

  const read = async (file: string) => {
    await view.navigate(Bun.pathToFileURL(file).href);

    return await view.evaluate<{
      paper: string;
      ink: string;
      bar: string;
      labels: string[];
      widths: number[];
      negativeGap: number;
      title: string;
      external: boolean;
    }>(`(() => {
      const root = document.documentElement;
      const bars = [...root.querySelectorAll(".MuiBarChart-element")];
      return {
        paper: getComputedStyle(root.querySelector(":scope > rect")).fill,
        ink: getComputedStyle(root.querySelector("text")).fill,
        bar: getComputedStyle(bars[0]).fill,
        labels: [...root.querySelectorAll("text")].map(node => node.textContent),
        widths: bars.map(node => node.getBoundingClientRect().width),
        negativeGap: bars[0].getBoundingClientRect().left - root.querySelector(".MuiChartsAxis-directionY .MuiChartsAxis-line").getBoundingClientRect().left,
        title: root.querySelector("title").textContent,
        external: Boolean(root.querySelector("script, foreignObject, image, [href]")),
      };
    })()`);
  };

  const light = await read(svg.light);
  const dark = await read(svg.dark);
  expect(light.title).toBe("price (EUR) by area");

  for (const label of ["A", "B", "C", light.title]) {
    expect(light.labels).toContain(label);
  }

  expect(light.negativeGap).toBeGreaterThan(1);
  expect(light.widths).toHaveLength(3);
  expect(light.widths[1]).toBe(0);
  expect(light.external).toBe(false);
  expect(dark.external).toBe(false);
  expect(dark.labels).toEqual(light.labels);
  expect(dark.widths).toEqual(light.widths);
  expect(light.paper).not.toBe(dark.paper);
  expect(light.ink).not.toBe(dark.ink);
  expect(light.bar).not.toBe(dark.bar);
});

test("long labels, unbroken captions, crowded ticks and short bars stay readable in a 600px column", async () => {
  expect(await delivered(crowdedTicks, runs.crowdedTicks)).toContain(
    ">-2E8</tspan>"
  );

  for (const run of [
    runs.chart,
    runs.longLabels,
    runs.crowdedTicks,
    runs.shortBar,
    runs.unbrokenCaption,
  ]) {
    const { minimumWidth, checks } = artifact(success(run));
    expect(minimumWidth).toBeLessThanOrEqual(600);
    expect(checks.join(" ")).toContain(`at least ${minimumWidth}px wide`);
  }
});

test("a caption without spaces wraps in both SVGs without losing text", async () => {
  const { svg } = artifact(success(runs.unbrokenCaption));

  for (const xml of await readSvgs(svg)) {
    const lines = Array.from(
      xml.matchAll(/<text [^>]*font-weight="650"[^>]*>(?<line>[^<]*)/gu),
      (match) => match.groups?.["line"]
    );

    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join("")).toBe(`${unbrokenName} (EUR) by area`);
  }
});

test("an existing dark SVG survives a failed render without partial siblings", async () => {
  fails(runs.collision);
  expect(runs.collision.files).toEqual([false, false, false, true]);
  expect(await Bun.file(runs.existing).text()).toBe("keep");
});

test("one line per chart label, original line breaks in table cells", async () => {
  const html = await delivered(multiline, runs.multiline);
  expect(html).toContain(">Oslo Norway</tspan>");
  expect(html).toContain(">Copenhagen Denmark</tspan>");
  expect(html).toContain("Oslo&#13;\nNorway");
  expect(html).toContain("Copenhagen\nDenmark");
});

test("tables preserve identifiers, raw numbers, nulls and text without exposing other fields", async () => {
  const html = await delivered(records, runs.table);

  for (const value of [
    "001",
    "459960530011025223",
    "3733.08823529411756",
    "&lt;script&gt;",
    "<em>NULL</em>",
  ]) {
    expect(html).toContain(value);
  }

  expect(html).not.toContain("secret");
  expect(html).not.toContain("<svg");
  const { svg } = artifact(success(runs.table));

  for (const xml of await readSvgs(svg)) {
    expect(xml).toContain("459960530011025223");
    expect(xml).toContain("&lt;script&gt;");
    expect(xml).toContain(">NULL</text>");
    expect(xml).not.toContain("<script");
    expect(xml).not.toContain("secret");
  }
});

test("clipped labels and invisible nonzero bars cannot produce certified output", () => {
  for (const output of [runs.clipped, runs.invisible]) {
    fails(output);
    expect(output.files).toEqual([false, false, false, false]);
  }
});

test("StepLine offers increasing coordinates and rejects gaps, duplicate bindings and mixed units", () => {
  expect(report(success(runs.xy)).views).toMatchObject({
    StepLine: {
      props: { properties: { x: { enum: ["Time (s)", "End (s)"] } } },
    },
  });

  for (const run of runs.invalidLines) {
    expect(fails(run)).toContain("Invalid field selection");
    expect(run.files).toEqual([false, false, false, false]);
  }
});

test.each([
  ["lines", 4],
  ["intervals", 6],
] as const)(
  "StepLine preserves exact readings and the last x boundary for %s",
  async (name, end) => {
    const run = runs[name];
    const html = await delivered(readings, run);
    expect(html).toContain("81.0000000000000002");
    expect(html).not.toContain("Note");
    const { minimumWidth, svg } = artifact(success(run));
    expect(minimumWidth).toBeLessThanOrEqual(600);

    for (const xml of await readSvgs(svg)) {
      expect(xml).toContain(">Reading (V)</text>");
      expect(xml).toContain(">Limit (V)</text>");
      expect(xml).toContain(`>${end}</text>`);
      expect(xml).toContain(">V</text>");
      expect(xml).not.toMatch(/data-tick="y"[^>]*>0</u);
    }
  }
);

test("StepLine asks for a shorter yLabel before the title reaches the legend", () => {
  expect(fails(runs.longYLabel)).toContain("shorten yLabel");
  expect(runs.longYLabel.files).toEqual([false, false, false, false]);
});

test("StepLine moves the shared unit to the named y axis, not out of the table", async () => {
  const html = await delivered(readings, runs.labelled);
  expect(html).toContain(">Reading (V)</th>");
  expect(html).toContain(">Limit (V)</th>");

  for (const xml of await readSvgs(artifact(success(runs.labelled)).svg)) {
    expect(xml).toContain(">Voltage (V)</text>");
    expect(xml).toContain(">Reading</text>");
    expect(xml).toContain(">Limit</text>");
  }
});

test("StepLine identifies the missing band bound", () => {
  expect(fails(runs.missingUpper)).toMatch(/band.*upper/u);
});

test.each(["forecast", "heldForecast"] as const)(
  "StepLine fits both bounds and keeps exact decimals in the table for %s",
  async (name) => {
    const run = runs[name];
    const html = await delivered(forecast, run);
    expect(html).toContain(">Low (V)</th>");
    expect(html).toContain(">High (V)</th>");
    expect(html).toContain(">-40.0000000000000002</td>");

    for (const xml of await readSvgs(artifact(success(run)).svg)) {
      expect(xml).toContain('<polygon data-band="plot"');
      expect(xml.indexOf("<polygon")).toBeLessThan(xml.indexOf("<line"));
      expect(xml).toContain(">90% prediction interval</text>");
      expect(xml).toContain(">-40</text>");
      expect(xml).not.toContain("Low (V)");
      expect(xml).not.toContain("High (V)");
    }
  }
);

test("StepLine keeps wide starting ticks clear of the y axis and stacks long series names", async () => {
  expect(artifact(success(runs.negative)).minimumWidth).toBeLessThanOrEqual(
    600
  );
  const { svg } = artifact(success(runs.years));

  for (const xml of await readSvgs(svg)) {
    for (const label of ["1990", "2025", ...annualSeries]) {
      expect(xml).toContain(`>${label}</text>`);
    }
  }
});

test("StepLine fits large, negative, fractional, tiny and timestamp ranges in a 600px column", async () => {
  for (const run of runs.xyRanges) {
    expect(artifact(success(run)).minimumWidth).toBeLessThanOrEqual(600);
  }

  const [tenThousand, negativeToZero] = runs.xyRanges;

  if (tenThousand === undefined || negativeToZero === undefined) {
    throw new Error("expected range fixtures");
  }

  for (const xml of await readSvgs(artifact(success(tenThousand)).svg)) {
    expect(xml).not.toMatch(/data-tick="y"[^>]*>-/u);
    expect(xml).toContain(">8,000</text>");
    expect(xml).toContain(">10,000</text>");
  }

  for (const xml of await readSvgs(artifact(success(negativeToZero)).svg)) {
    expect(xml).not.toMatch(/data-tick="y"[^>]*>[1-9]/u);
    expect(xml).toContain(">-50,000</text>");
    expect(xml).toContain(">0</text>");
  }

  for (const xml of await readSvgs(artifact(success(runs.nestedUnit)).svg)) {
    expect(xml).toContain(">W/(m2 K)</text>");
  }
});

test("StepLine supports ISO date axes, clean interval titles and all-zero series", async () => {
  for (const run of [
    runs.calendarLine,
    runs.calendarIntervals,
    runs.namedIntervals,
    runs.xyZero,
  ]) {
    expect(artifact(success(run)).minimumWidth).toBeLessThanOrEqual(600);
  }

  for (const xml of await readSvgs(artifact(success(runs.calendarLine)).svg)) {
    expect(xml).toContain(">Jan 2027</text>");
    expect(xml).toContain(">Oct 2027</text>");
  }

  for (const xml of await readSvgs(
    artifact(success(runs.calendarIntervals)).svg
  )) {
    expect(xml).toContain(">Jan 2028</text>");
  }

  for (const xml of await readSvgs(
    artifact(success(runs.namedIntervals)).svg
  )) {
    expect(xml).toContain(">Volume (MW)</text>");
  }

  for (const xml of await readSvgs(artifact(success(runs.xyZero)).svg)) {
    expect(xml).toContain(">-1</text>");
    expect(xml).toContain(">1</text>");
  }
});
