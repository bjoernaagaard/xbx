import { contrastProblems } from "./contrast.ts";
import {
  COLUMN_WIDTH,
  MIN_TEXT_PX,
  minimumReadableWidth,
} from "./legibility.ts";
import { measure, selectors } from "./measure.ts";
import type { Facts } from "./measure.ts";
import { exportSvg, openSvg } from "./svg.ts";
import { xyProblems } from "./verify-xy.ts";
import type { XYPlot } from "./xy-plot.ts";

export interface BarPlot {
  kind: "bar";
  labels: readonly string[];
  values: readonly number[];
  caption: string;
}

export const barDomain = (values: readonly number[]) => {
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);

  return { low: low < 0 ? low - (high - low) * 0.04 : low, high };
};

export interface ExpectedView {
  headers: readonly string[];
  rows: readonly (readonly string[])[];
  numeric: readonly boolean[];
  chart?: BarPlot | XYPlot;
}

const WIDTH = 1100;

// Gap: Start at normal height to avoid hidden Chrome windows stalling capture. https://bun.com/docs/runtime/webview
const WINDOW_HEIGHT = 800;
const MAX_HEIGHT = 16_384;
const DEADLINE_MS = 30_000;
const ROUNDING_PX = 0.6;
const MIN_VISIBLE_PX = 1;

type Mark = Facts["bars"][number];

type Block = Facts["captions"][number];

type Box = Block["content"];

const near = (actual: number, wanted: number) =>
  Math.abs(actual - wanted) <= ROUNDING_PX;

const inside = (inner: Box, outer: Box) =>
  inner.left >= outer.left - ROUNDING_PX &&
  inner.right <= outer.right + ROUNDING_PX &&
  inner.top >= outer.top - ROUNDING_PX &&
  inner.bottom <= outer.bottom + ROUNDING_PX;

const readable = (block: Block) =>
  block.shown &&
  block.unclipped &&
  (block.text === "" || inside(block.content, block));

const same = (actual: readonly string[], wanted: readonly string[]) =>
  actual.length === wanted.length &&
  actual.every((text, i) => text === wanted[i]);

const textOf = (marks: readonly Mark[]) => marks.map(({ text }) => text);

const listed = (problem: string, affected: readonly string[]) =>
  affected.length === 0 ? [] : [`${problem} (${affected.length} affected)`];

const when = (failed: boolean, problem: string) => (failed ? [problem] : []);

const tableProblems = (
  { tables, head, body }: Facts,
  { headers, rows, numeric, chart }: ExpectedView
) => {
  if (tables !== 1 || head.length !== 1) {
    return [
      `expected one table with one header row, found ${tables} and ${head.length}`,
    ];
  }

  const wrongRow = rows.findIndex(
    (row, i) => !same(textOf(body[i] ?? []), row)
  );

  const cells = [...head, ...body].flat();

  const misaligned = headers.filter(
    (_, column) =>
      numeric[column] === true &&
      [...head, ...body].some((row) => row[column]?.numeric !== true)
  );

  return [
    ...when(
      numeric.length !== headers.length,
      "numeric flags do not match the headers"
    ),
    ...when(
      !same(head.flatMap(textOf), headers),
      "table headers differ from the source"
    ),
    ...when(
      head.flat().some((cell) => cell.scope !== "col"),
      "a column header lacks scope=col"
    ),
    ...when(
      body.length !== rows.length,
      `table has ${body.length} rows, expected ${rows.length}`
    ),
    ...when(
      wrongRow !== -1,
      `table row ${wrongRow + 1} differs from the source`
    ),
    ...when(
      chart?.kind === "bar" && body.some((row) => row[0]?.scope !== "row"),
      "a row header lacks scope=row"
    ),
    ...listed(
      "numeric columns are not right-aligned with tabular numerals",
      misaligned
    ),
    ...listed(
      "table cells are hidden or clipped",
      textOf(cells.filter((cell) => !readable(cell)))
    ),
  ];
};

const labelProblems = (
  axis: string,
  labels: readonly Mark[],
  svg: Box,
  separate: (previous: Mark, next: Mark) => boolean
) => [
  ...listed(
    `${axis} labels are hidden or clipped`,
    textOf(
      labels.filter(
        (label) =>
          !label.shown ||
          label.right <= label.left ||
          label.text.includes("\n") ||
          !inside(label, svg)
      )
    )
  ),
  ...listed(
    `${axis} labels overlap the previous label`,
    textOf(
      labels.filter((label, i) => {
        const previous = labels[i - 1];

        return previous !== undefined && !separate(previous, label);
      })
    )
  ),
];

const barProblems = (
  { bars, categoryLabels }: Facts,
  { labels, values }: BarPlot,
  axis: Mark,
  zeroLine: Mark
) => {
  const { low, high } = barDomain(values);
  const span = high - low;
  const scale = span === 0 ? 0 : (axis.right - axis.left) / span;
  const zero = span === 0 ? zeroLine.left : axis.left - low * scale;

  const named = (test: (bar: Mark, value: number, i: number) => boolean) =>
    labels.filter((_, i) => {
      const bar = bars[i];
      const value = values[i];

      return bar === undefined || value === undefined || test(bar, value, i);
    });

  const misplaced = named((bar, value) => {
    const end = zero + value * scale;

    return !(
      near(bar.left, Math.min(zero, end)) &&
      near(bar.right, Math.max(zero, end))
    );
  });

  const unreadable = named(
    (bar, value) =>
      value !== 0 && bar.right - bar.left - zeroLine.stroke / 2 < MIN_VISIBLE_PX
  );

  const hidden = named(
    (bar, value) =>
      value !== 0 && bar.right > bar.left && !(bar.shown && bar.unclipped)
  );

  const unpaired = named((bar, _, i) => {
    const label = categoryLabels[i];

    const middle =
      label === undefined ? Number.NaN : (label.top + label.bottom) / 2;

    const previous = bars[i - 1];

    return !(
      bar.top < middle &&
      middle < bar.bottom &&
      (previous === undefined || previous.bottom <= bar.top + ROUNDING_PX)
    );
  });

  return [
    ...when(
      !near(zeroLine.left, zero) ||
        zeroLine.left < axis.left - ROUNDING_PX ||
        zeroLine.left > axis.right + ROUNDING_PX,
      "the reference line is not at zero"
    ),
    ...when(
      !zeroLine.shown ||
        bars.some(
          (bar) => bar.top < zeroLine.top || bar.bottom > zeroLine.bottom
        ),
      "the zero line does not cover every bar"
    ),
    ...listed("bars do not match their values", misplaced),
    ...listed("bars are too short to see", unreadable),
    ...listed("bars are hidden or clipped", hidden),
    ...listed("bars are not in line with their labels", unpaired),
  ];
};

const chartProblems = (facts: Facts, chart: BarPlot) => {
  const { captions, svgs, bars, categoryLabels, valueLabels } = facts;
  const [caption] = captions;
  const [svg] = svgs;
  const [axis] = facts.valueLines;
  const [zeroLine] = facts.zeroLines;

  if (
    caption === undefined ||
    svg === undefined ||
    axis === undefined ||
    zeroLine === undefined ||
    facts.figures !== 3 ||
    captions.length !== 1 ||
    facts.valueLines.length !== 1 ||
    facts.categoryLines.length !== 1 ||
    facts.zeroLines.length !== 1
  ) {
    return [
      "expected one captioned chart with one value axis, one category axis and one zero line",
    ];
  }

  if (bars.length !== chart.values.length) {
    return [`chart has ${bars.length} bars, expected ${chart.values.length}`];
  }

  return [
    ...when(
      caption.text !== chart.caption || !readable(caption),
      "the chart caption is wrong, hidden or clipped"
    ),
    ...when(!facts.named, "the chart image is not named by its caption"),
    ...when(!svg.shown || !svg.unclipped, "the chart is hidden or clipped"),
    ...when(
      !same(textOf(categoryLabels), chart.labels),
      "category labels differ from the source"
    ),
    ...when(
      valueLabels.length <
        (chart.values.some((value) => value !== 0) ? 2 : 1) ||
        new Set(textOf(valueLabels)).size !== valueLabels.length,
      "the value axis needs distinct, readable labels"
    ),
    ...labelProblems(
      "category",
      categoryLabels,
      svg,
      (previous, next) => previous.bottom <= next.top + ROUNDING_PX
    ),
    ...labelProblems(
      "value",
      valueLabels,
      svg,
      (previous, next) => previous.right <= next.left + ROUNDING_PX
    ),
    ...barProblems(facts, chart, axis, zeroLine),
  ];
};

const problemsIn = (facts: Facts, expected: ExpectedView) => [
  ...when(facts.scripts > 0, "the document contains scripts"),
  ...when(
    facts.page.width > facts.viewport.width,
    `the page is ${facts.page.width}px wide, over the ${WIDTH}px viewport`
  ),
  ...when(
    facts.page.height !== facts.viewport.height,
    "the page height changed while it was measured"
  ),
  ...tableProblems(facts, expected),
  ...when(
    expected.chart === undefined && facts.figures > 0,
    "found a chart where only a table was expected"
  ),
  ...(expected.chart?.kind === "bar"
    ? chartProblems(facts, expected.chart)
    : []),
];

const load = async (view: Bun.WebView, html: string) => {
  const loaded = { resources: 0, pageError: false };

  await view.navigate("about:blank");

  view.addEventListener("Network.requestWillBeSent", () => {
    loaded.resources += 1;
  });

  view.addEventListener("Runtime.exceptionThrown", () => {
    loaded.pageError = true;
  });
  await view.cdp("Runtime.enable");
  await view.cdp("Network.enable");

  const { frameTree } = await view.cdp<{
    frameTree: { frame: { id: string } };
  }>("Page.getFrameTree");

  await view.cdp("Page.setDocumentContent", {
    frameId: frameTree.frame.id,
    html,
  });

  return loaded;
};

const readFacts = async (view: Bun.WebView) =>
  await view.evaluate<Facts>(
    `document.fonts.ready.then(() => (${measure.toString()})(${JSON.stringify(selectors)}))`
  );

const checkSvg = async (
  view: Bun.WebView,
  name: string,
  xml: string,
  chart: ExpectedView["chart"]
) => {
  await openSvg(view, xml);

  const problems = await contrastProblems(view, name);
  const minimumWidth = await minimumReadableWidth(view);

  return {
    minimumWidth,
    problems: [
      ...problems,
      ...(chart?.kind === "xy" ? await xyProblems(view, chart) : []),
      ...when(
        chart !== undefined && minimumWidth > COLUMN_WIDTH,
        `${name} text falls below ${MIN_TEXT_PX}px in a ${COLUMN_WIDTH}px column (needs ${minimumWidth}px)`
      ),
    ],
  };
};

const shoot = async (
  view: Bun.WebView,
  html: string,
  expected: ExpectedView
) => {
  const loaded = await load(view, html);

  await view.resize(WIDTH, 1);

  const height = await view.evaluate<number>(
    "document.fonts.ready.then(() => document.documentElement.scrollHeight)"
  );

  if (height > MAX_HEIGHT) {
    throw new Error(
      `The page is ${height}px tall and Chrome captures at most ${MAX_HEIGHT}px. Use a smaller result.`
    );
  }

  await view.resize(WIDTH, height);

  const facts = await readFacts(view);

  const problems = [
    ...when(loaded.resources > 0, "the document loads external resources"),
    ...when(loaded.pageError, "the page raised an exception"),
    ...problemsIn(facts, expected),
    ...(expected.chart?.kind === "xy"
      ? await xyProblems(view, expected.chart)
      : []),
    ...(await contrastProblems(view, "page")),
  ];

  if (problems.length > 0) {
    const hint =
      expected.chart === undefined ? "" : " Try a DataTable instead.";

    throw new Error(`Figure check failed: ${problems.join("; ")}.${hint}`);
  }

  const png = await view.screenshot();
  const size = await new Bun.Image(png).metadata();

  if (size.width !== WIDTH || size.height !== height) {
    throw new Error(
      `Chrome captured ${size.width}x${size.height}px, expected ${WIDTH}x${height}px.`
    );
  }

  const { chart } = expected;
  const svg = await exportSvg(view, chart !== undefined);
  const light = await checkSvg(view, "light.svg", svg.light, chart);
  const dark = await checkSvg(view, "dark.svg", svg.dark, chart);
  const issues = [...light.problems, ...dark.problems];

  if (issues.length > 0) {
    throw new Error(`Figure check failed: ${issues.join("; ")}.`);
  }

  return {
    png,
    svg,
    minimumWidth: Math.max(light.minimumWidth, dark.minimumWidth),
    width: size.width,
    height: size.height,
  };
};

const withChrome = async <A>(work: (view: Bun.WebView) => Promise<A>) => {
  await using view = new Bun.WebView({
    backend: { type: "chrome", url: false },
    width: WIDTH,
    height: WINDOW_HEIGHT,
  });

  const { promise: expired, reject } = Promise.withResolvers<never>();

  const timer = setTimeout(() => {
    reject(
      new Error(`Chrome did not finish within ${DEADLINE_MS / 1000} seconds.`)
    );
  }, DEADLINE_MS);

  try {
    return await Promise.race([work(view), expired]);
  } finally {
    clearTimeout(timer);
  }
};

export const capture = async (html: string, expected: ExpectedView) =>
  await withChrome(async (view) => await shoot(view, html, expected));

const widest = (labels: readonly Mark[]) =>
  Math.ceil(Math.max(0, ...labels.map(({ left, right }) => right - left)));

export const measureLabels = async (html: string) =>
  await withChrome(async (view) => {
    await load(view, html);

    const {
      categoryLabels,
      valueLabels,
      seriesLabels,
      xTicks,
      yTicks,
      yTitles,
    } = await readFacts(view);

    return {
      category: widest(categoryLabels),
      value: widest(valueLabels),
      series: widest(seriesLabels),
      xTick: widest(xTicks),
      yTick: widest(yTicks),
      yTitle: widest(yTitles),
    };
  });

export type LabelWidths = Awaited<ReturnType<typeof measureLabels>>;
