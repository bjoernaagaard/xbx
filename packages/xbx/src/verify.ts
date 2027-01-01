import { barClasses } from "@mui/x-charts/BarChart";
import { axisClasses } from "@mui/x-charts/ChartsAxis";
import { referenceLineClasses } from "@mui/x-charts/ChartsReferenceLine";

export interface ExpectedView {
  headers: readonly string[];
  rows: readonly (readonly string[])[];
  numeric: readonly boolean[];
  chart?: {
    labels: readonly string[];
    values: readonly number[];
    caption: string;
  };
}

type Chart = NonNullable<ExpectedView["chart"]>;

const WIDTH = 1100;

// Gap: Start at normal height to avoid hidden Chrome windows stalling capture. https://bun.com/docs/runtime/webview
const WINDOW_HEIGHT = 800;
const MAX_HEIGHT = 16_384;
const DEADLINE_MS = 30_000;
const ROUNDING_PX = 0.6;
const MIN_VISIBLE_PX = 1;

const selectors = {
  bar: `.${barClasses.element}`,
  categoryLabel: `.${axisClasses.directionY} .${axisClasses.tickLabel}`,
  categoryLine: `.${axisClasses.directionY} .${axisClasses.line}`,
  valueLabel: `.${axisClasses.directionX} .${axisClasses.tickLabel}`,
  valueLine: `.${axisClasses.directionX} .${axisClasses.line}`,
  zeroLine: `.${referenceLineClasses.vertical} .${referenceLineClasses.line}`,
};

const measure = (query: typeof selectors) => {
  const root = document.documentElement;
  const all = (selector: string) => [...root.querySelectorAll(selector)];

  const mark = (element: Element) => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    const x = Math.min(0.5, (right - left) / 2);
    const y = Math.min(0.5, (bottom - top) / 2);
    const lines = [...element.querySelectorAll("tspan")];

    const corners: [number, number][] = [
      [left + x, top + y],
      [right - x, bottom - y],
    ];

    return {
      left,
      right,
      top,
      bottom,
      shown: element.checkVisibility({
        opacityProperty: true,
        visibilityProperty: true,
      }),
      unclipped: corners.every((corner) =>
        root.ownerDocument
          .elementsFromPoint(...corner)
          .some((hit) => element.contains(hit))
      ),
      stroke: Number(getComputedStyle(element).strokeWidth.replace("px", "")),
      text:
        lines.length === 0
          ? element.textContent
          : lines.map((line) => line.textContent).join("\n"),
    };
  };

  const block = (element: Element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const { left, right, top, bottom } = range.getBoundingClientRect();
    const style = getComputedStyle(element);

    return {
      ...mark(element),
      content: { left, right, top, bottom },
      scope:
        element.tagName === "TH" ? (element.getAttribute("scope") ?? "") : null,
      numeric:
        ["right", "end"].includes(style.textAlign) &&
        style.fontVariantNumeric.includes("tabular-nums"),
    };
  };

  const marks = (selector: string) => all(selector).map(mark);

  const rows = (selector: string) =>
    all(selector).map((row) => [...row.children].map(block));

  const captions = all("figure > figcaption");
  const name = all("figure > [role=img]")[0]?.getAttribute("aria-labelledby");

  return {
    viewport: { width: innerWidth, height: innerHeight },
    page: {
      width: root.scrollWidth,
      height: root.scrollHeight,
    },
    scripts: document.scripts.length,
    tables: all("table").length,
    head: rows("table > thead > tr"),
    body: rows("table > tbody > tr"),
    figures: all("figure, [role=img], svg").length,
    captions: captions.map(block),
    named: Boolean(name) && captions[0]?.id === name,
    svgs: marks("figure > [role=img] svg"),
    bars: marks(query.bar),
    categoryLabels: marks(query.categoryLabel),
    categoryLines: marks(query.categoryLine),
    valueLabels: marks(query.valueLabel),
    valueLines: marks(query.valueLine),
    zeroLines: marks(query.zeroLine),
  };
};

type Facts = ReturnType<typeof measure>;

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
      chart !== undefined && body.some((row) => row[0]?.scope !== "row"),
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
  { labels, values }: Chart,
  axis: Mark,
  zeroLine: Mark
) => {
  const low = Math.min(0, ...values);
  const span = Math.max(0, ...values) - low;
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

const chartProblems = (facts: Facts, chart: Chart) => {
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
  ...(expected.chart === undefined
    ? when(facts.figures > 0, "found a chart where only a table was expected")
    : chartProblems(facts, expected.chart)),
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

  const facts = await view.evaluate<Facts>(
    `(${measure.toString()})(${JSON.stringify(selectors)})`
  );

  const problems = [
    ...when(loaded.resources > 0, "the document loads external resources"),
    ...when(loaded.pageError, "the page raised an exception"),
    ...problemsIn(facts, expected),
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

  return { png, width: size.width, height: size.height };
};

export const capture = async (html: string, expected: ExpectedView) => {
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
    return await Promise.race([shoot(view, html, expected), expired]);
  } finally {
    clearTimeout(timer);
  }
};
