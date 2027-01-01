import { beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { barClasses } from "@mui/x-charts/BarChart";
import { Schema } from "effect";

import beforePage from "./fixtures/review/before.html";
import {
  CAPACITY,
  CATEGORY,
  GENERATION,
  Rows,
} from "./fixtures/review/rows.ts";

const PACKAGE = path.resolve(import.meta.dir, "..");
const FIXTURES = path.join(import.meta.dir, "fixtures/review");
const OUTPUT = path.join(PACKAGE, "out");

await mkdir(OUTPUT, { recursive: true });

const ARTIFACTS = await mkdtemp(path.join(OUTPUT, "review-"));
const SECONDARY_AXIS = 'yaxis: "y2"';
const OVERLAY = 'overlaying: "y"';
const SETUP_TIMEOUT = 60_000;

const LintReport = Schema.fromJsonString(
  Schema.Struct({
    diagnostics: Schema.Array(
      Schema.Struct({
        labels: Schema.Array(
          Schema.Struct({
            span: Schema.Struct({
              length: Schema.Int,
              offset: Schema.Int,
            }),
          })
        ),
      })
    ),
    number_of_files: Schema.Int,
  })
);

interface PlotlyFacts {
  marks: { bars: number; points: number };
  overlaying: string;
  ranges: [number, number][];
  traces: { axis: string; name: string; x: string[]; y: number[] }[];
}

interface FigureFacts {
  bars: { left: number; width: number }[];
  cells: string[][];
  exitCode: number;
  labels: { text: string; top: number }[];
  text: string;
}

const source = await Bun.file(path.join(FIXTURES, "solar.json")).bytes();
const rows = Schema.decodeSync(Rows)(new TextDecoder().decode(source));
const states = rows.map((row) => row[CATEGORY]);

const openView = () =>
  new Bun.WebView({
    backend: { type: "chrome", url: false },
    height: 560,
    width: 1100,
  });

const lint = async (code: string) => {
  const project = await mkdtemp(path.join(tmpdir(), "xbx-review-"));

  try {
    await Bun.write(path.join(project, "chart.tsx"), code);

    const run = Bun.spawnSync(
      [
        process.execPath,
        "lint",
        "--no-script",
        "--disable-nested-config",
        "--no-inline-config",
        "--config",
        path.join(PACKAGE, "lint/review.json"),
        "--format",
        "json",
      ],
      { cwd: project }
    );

    const report = Schema.decodeSync(LintReport)(run.stdout.toString());

    return {
      files: report.number_of_files,
      flagged: report.diagnostics.flatMap(({ labels }) =>
        labels.map(({ span }) =>
          code.slice(span.offset, span.offset + span.length)
        )
      ),
    };
  } finally {
    await rm(project, { recursive: true });
  }
};

const drawBefore = async () => {
  using server = Bun.serve({
    development: false,
    hostname: "127.0.0.1",
    port: 0,
    routes: {
      "/": beforePage,
      "/solar.json": () =>
        new Response(source, {
          headers: { "content-type": "application/json" },
        }),
    },
  });

  await using view = openView();
  await view.navigate(server.url.href);
  await view.resize(1100, 560);

  const facts = await view.evaluate<PlotlyFacts>(`new Promise((resolve) => {
    const read = () => {
      const plot = document.querySelector(".js-plotly-plot");
      const points = plot?.querySelectorAll(".scatterlayer .point").length;
      if (!points) return requestAnimationFrame(read);
      const { yaxis, yaxis2 } = plot._fullLayout;
      resolve({
        marks: { bars: plot.querySelectorAll(".barlayer .point").length, points },
        overlaying: yaxis2.overlaying,
        ranges: [yaxis.range, yaxis2.range],
        traces: plot.data.map(({ name, x, y, yaxis: axis = "y" }) => ({ axis, name, x, y })),
      });
    };
    document.fonts.ready.then(read);
  })`);

  await Bun.write(path.join(ARTIFACTS, "before.png"), await view.screenshot());

  return facts;
};

const renderAfter = async (
  measure: typeof CAPACITY | typeof GENERATION,
  name: string
) => {
  const outdir = path.join(ARTIFACTS, name);
  const viewPath = path.join(ARTIFACTS, `${name}.view.json`);

  await Bun.write(
    viewPath,
    JSON.stringify({
      element: {
        props: { category: CATEGORY, measure },
        type: "BarComparison",
      },
      sha256: Bun.SHA256.hash(source, "hex"),
    })
  );

  await using run = Bun.spawn(
    [
      path.resolve(PACKAGE, "../../node_modules/.bin/xbx"),
      "render",
      viewPath,
      "--outdir",
      outdir,
    ],
    { stderr: "inherit", stdin: source, stdout: "ignore" }
  );

  const exitCode = await run.exited;

  await using view = openView();
  await view.navigate(Bun.pathToFileURL(path.join(outdir, "index.html")).href);

  const facts = await view.evaluate<Omit<FigureFacts, "exitCode">>(
    `document.fonts.ready.then(() => {
      const states = new Set(${JSON.stringify(states)});
      const box = (element) => element.getBoundingClientRect();
      return {
        bars: Array.from(document.querySelectorAll(".${barClasses.element}"), box)
          .toSorted((a, b) => a.top - b.top)
          .map(({ left, width }) => ({ left, width })),
        cells: Array.from(document.querySelectorAll("table tr"), (row) =>
          Array.from(row.cells, (cell) => cell.textContent)
        ),
        labels: Array.from(document.querySelectorAll("svg text"))
          .filter((element) => states.has(element.textContent))
          .map((element) => ({ text: element.textContent, top: box(element).top }))
          .toSorted((a, b) => a.top - b.top),
        text: document.body.innerText,
      };
    })`
  );

  return { ...facts, exitCode } satisfies FigureFacts;
};

describe("review lint", () => {
  let results: Awaited<ReturnType<typeof lint>>[] = [];

  beforeAll(async () => {
    const before = await Bun.file(path.join(FIXTURES, "before.tsx")).text();
    const withoutTrace = before.replace(`${SECONDARY_AXIS},`, "");
    const withoutOverlay = before.replace(`${OVERLAY},`, "");

    results = await Promise.all(
      [
        before,
        withoutTrace,
        withoutOverlay,
        withoutTrace.replace(`${OVERLAY},`, ""),
        `const axis = {"yaxis": "y10" as const, "overlaying": "y3"}; const unrelated = {yaxis: "y2foo", overlaying: "yellow"};`,
      ].map(lint)
    );
  }, SETUP_TIMEOUT);

  test("flags each dual-axis property until both are gone", () => {
    expect(results).toEqual([
      { files: 1, flagged: [SECONDARY_AXIS, OVERLAY] },
      { files: 1, flagged: [OVERLAY] },
      { files: 1, flagged: [SECONDARY_AXIS] },
      { files: 1, flagged: [] },
      { files: 1, flagged: ['"yaxis": "y10" as const', '"overlaying": "y3"'] },
    ]);
  });
});

describe("before: React Plotly", () => {
  let facts: PlotlyFacts;

  beforeAll(async () => {
    facts = await drawBefore();
  }, SETUP_TIMEOUT);

  test("holds exactly the source values", () => {
    expect(facts.traces).toEqual([
      {
        axis: "y",
        name: CAPACITY,
        x: states,
        y: rows.map((row) => row[CAPACITY]),
      },
      {
        axis: "y2",
        name: GENERATION,
        x: states,
        y: rows.map((row) => row[GENERATION]),
      },
    ]);
  });

  test("draws every row on two different overlaid scales", () => {
    expect(facts.marks).toEqual({ bars: rows.length, points: rows.length });
    expect(facts.overlaying).toBe("y");
    expect(facts.ranges[0]).not.toEqual(facts.ranges[1]);
  });
});

describe("after: one xbx view per measure from the same bytes", () => {
  let capacity: FigureFacts;
  let generation: FigureFacts;

  beforeAll(async () => {
    [capacity, generation] = await Promise.all([
      renderAfter(CAPACITY, "after-capacity"),
      renderAfter(GENERATION, "after-generation"),
    ]);
  }, SETUP_TIMEOUT);

  test.each([CAPACITY, GENERATION] as const)(
    "%s matches the source in its table, labels and bars",
    (measure) => {
      const figure = measure === CAPACITY ? capacity : generation;
      const values = rows.map((row) => row[measure]);
      const longest = Math.max(...figure.bars.map(({ width }) => width));
      const scale = longest / Math.max(...values);

      expect(figure.exitCode).toBe(0);
      expect(figure.text).toContain(measure);
      expect(figure.labels.map(({ text }) => text)).toEqual(states);
      expect(figure.cells).toEqual([
        [CATEGORY, measure],
        ...rows.map((row) => [row[CATEGORY], String(row[measure])]),
      ]);
      expect(
        new Set(figure.bars.map(({ left }) => Math.round(left))).size
      ).toBe(1);
      expect(figure.bars).toHaveLength(rows.length);
      expect(
        Math.max(
          ...figure.bars.map(({ width }, index) =>
            Math.abs(width - (values[index] ?? Number.NaN) * scale)
          )
        )
      ).toBeLessThan(1);
    }
  );

  test("lines up the same states in both figures", () => {
    expect(generation.labels).toEqual(capacity.labels);
  });
});
