import { mkdir, open, unlink } from "node:fs/promises";
import path from "node:path";

import { nestedToFlat } from "@json-render/core";
import { renderSpec } from "@json-render/react/server";
import type { ServerComponents } from "@json-render/react/server";
import { BarChart } from "@mui/x-charts/BarChart";
import { ChartsReferenceLine } from "@mui/x-charts/ChartsReferenceLine";
import { renderToStaticMarkup } from "react-dom/server";

import { bandFields } from "./catalog.ts";
import type { ViewCatalog, ViewElement } from "./catalog.ts";
import { CHART_WIDTH, MIN_TEXT_PX } from "./legibility.ts";
import { axisLabel, cellText } from "./result.ts";
import type { QueryResult } from "./result.ts";
import { themes } from "./svg.ts";
import { barDomain, capture, measureLabels } from "./verify.ts";
import type { BarPlot, ExpectedView, LabelWidths } from "./verify.ts";
import { xyPlot } from "./xy-plot.ts";
import { StepLine } from "./xy.tsx";

const LABEL_PX = 14;
const LABEL_GAP = 10;
const MIN_PLOT_WIDTH = 150;
const SHORTER_IN_SCIENTIFIC = 10_000;

// Upstream: D3 rounds tick steps to 1, 2 or 5 and can draw √2.5 times the requested intervals. https://github.com/d3/d3-array/blob/main/src/ticks.js
const MAX_INTERVALS_PER_TICK = Math.sqrt(2.5);

const styles = `
body{margin:0 auto;padding:24px;max-width:1050px;background:${themes.light.paper};color:${themes.light.ink};font:16px/1.45 system-ui,sans-serif}
figure{margin:0 auto;width:${CHART_WIDTH}px}
figcaption,caption{font-size:21px;font-weight:650;line-height:1.35;text-align:left;padding-bottom:12px;white-space:pre-wrap}
figcaption{overflow-wrap:anywhere}
table{border-collapse:collapse;min-width:50%;margin:12px auto 0}
th,td{font-weight:400;text-align:left;padding:7px 14px;border-bottom:1px solid ${themes.light.rule};white-space:pre-wrap}
thead th{background:#edf3f7;font-weight:600}
.numeric{text-align:right;font-variant-numeric:tabular-nums}
em{font-size:0.88em;color:#566578}
footer{margin-top:16px;color:#46576a;font-size:14px}
`;

const ordinary = new Intl.NumberFormat("en", { maximumSignificantDigits: 6 });

const scientific = new Intl.NumberFormat("en", {
  notation: "scientific",
  maximumSignificantDigits: 6,
});

const tickFormatter = (crowded: boolean) => (value: number) => {
  if (value === 0) {
    return "0";
  }

  const magnitude = Math.abs(value);

  return (
    crowded || magnitude < 0.0001 || magnitude >= 1e9 ? scientific : ordinary
  ).format(value);
};

const chartLayout = (
  values: readonly number[],
  { category, value }: LabelWidths
) => {
  const { low, high } = barDomain(values);
  const tickWidth = value + LABEL_GAP;
  const endMargin = Math.ceil(tickWidth / 2);

  const categoryWidth = Math.min(
    Math.max(category + LABEL_GAP, endMargin),
    CHART_WIDTH - endMargin - MIN_PLOT_WIDTH
  );

  const plotWidth = CHART_WIDTH - endMargin - categoryWidth;
  const fitting = Math.floor(plotWidth / tickWidth / MAX_INTERVALS_PER_TICK);
  const fewest = low < 0 && high > 0 ? 3 : 2;

  return {
    categoryWidth,
    endMargin,
    domainLimit:
      low < 0 ? () => ({ min: low, max: high }) : ("strict" as const),
    tickNumber: Math.min(Math.max(fitting, fewest), 5),
    valueFormatter: tickFormatter(
      fitting < fewest && Math.max(-low, high) >= SHORTER_IN_SCIENTIFIC
    ),
  };
};

const Comparison = ({
  chart,
  layout: { categoryWidth, endMargin, domainLimit, tickNumber, valueFormatter },
}: {
  chart: BarPlot;
  layout: ReturnType<typeof chartLayout>;
}) => (
  <figure>
    <figcaption id="caption">{chart.caption}</figcaption>
    <div role="img" aria-labelledby="caption">
      <BarChart
        id="bars"
        width={CHART_WIDTH}
        height={chart.labels.length * 32 + 55}
        layout="horizontal"
        renderer="svg-single"
        skipAnimation
        disableKeyboardNavigation
        hideLegend
        series={[{ data: [...chart.values], color: themes.light.accent }]}
        margin={{ left: 0, right: endMargin }}
        xAxis={[
          {
            scaleType: "linear",
            domainLimit,
            tickNumber,
            tickLabelStyle: { fontSize: LABEL_PX },
            valueFormatter,
          },
        ]}
        yAxis={[
          {
            scaleType: "band",
            data: [...chart.labels],
            width: categoryWidth,
            tickLabelStyle: { fontSize: LABEL_PX },
            tickLabelInterval: () => true,
          },
        ]}
      >
        <ChartsReferenceLine x={0} lineStyle={{ stroke: "#22364a" }} />
      </BarChart>
    </div>
  </figure>
);

const project = (
  result: QueryResult,
  headers: readonly string[],
  comparison: boolean
) => {
  const byName = new Map(
    result.columns.map(({ name }, index) => [name, index])
  );

  const indices = headers.map((name) => {
    const index = byName.get(name);

    if (index === undefined) {
      throw new Error("Selected field missing from result.");
    }

    return index;
  });

  const cells = result.rows.map((row) =>
    indices.map((index) => {
      const value = row[index];

      if (value === undefined) {
        throw new Error("Selected field missing from result.");
      }

      return value;
    })
  );

  const rows = cells.map((row) => row.map(cellText));

  const numeric = indices.map((index, i) => {
    const kinds = result.columns[index]?.kinds;

    return (
      !(comparison && i === 0) &&
      kinds?.includes("number") === true &&
      kinds.every((kind) => kind === "number" || kind === "null")
    );
  });

  return { headers, cells, numeric, rows };
};

type Projection = ReturnType<typeof project>;

const Table = ({
  data,
  comparison,
}: {
  data: Projection;
  comparison: boolean;
}) => (
  <table>
    {comparison ? null : <caption>Query result</caption>}
    <thead>
      <tr>
        {data.headers.map((name, i) => (
          <th
            key={name}
            scope="col"
            className={data.numeric[i] === true ? "numeric" : undefined}
          >
            {name}
          </th>
        ))}
      </tr>
    </thead>
    <tbody>
      {data.cells.map((row, index) => (
        <tr key={index}>
          {row.map((cell, i) => {
            const key = data.headers[i];

            if (comparison && i === 0) {
              return (
                <th key={key} scope="row">
                  {cellText(cell)}
                </th>
              );
            }

            return (
              <td
                key={key}
                className={data.numeric[i] === true ? "numeric" : undefined}
              >
                {cell === null ? <em>{cellText(cell)}</em> : cellText(cell)}
              </td>
            );
          })}
        </tr>
      ))}
    </tbody>
  </table>
);

const documentFor = (
  result: QueryResult,
  catalog: ViewCatalog,
  element: ViewElement,
  labelWidths: LabelWidths
) => {
  let expected: ExpectedView | undefined;

  const components: ServerComponents<typeof catalog> = {
    BarComparison: ({ props: { category, measure, unit } }) => {
      const headers =
        unit === undefined ? [category, measure] : [category, measure, unit];

      const data = project(result, headers, true);

      const chart = {
        kind: "bar" as const,
        caption: `${measure}${unit === undefined ? "" : ` (${data.rows[0]?.[2]})`} by ${category}`,
        // Gap: SSR cannot measure multiline SVG text. https://mui.com/x/react-charts/quickstart/#server-side-rendering
        labels: data.rows.map(([label]) => axisLabel(String(label))),
        values: data.rows.map(([, value]) => Number(value)),
      };

      expected = { ...data, chart };

      return (
        <>
          <Comparison
            chart={chart}
            layout={chartLayout(chart.values, labelWidths)}
          />
          <Table data={data} comparison />
        </>
      );
    },
    StepLine: ({ props: { x, xEnd, yLabel, band, line = [], step = [] } }) => {
      const headers = [
        x,
        ...(xEnd === undefined ? [] : [xEnd]),
        ...line,
        ...step,
        ...bandFields(band),
      ];

      const data = project(result, headers, false);

      const chart = xyPlot(headers, data.rows, {
        intervals: xEnd !== undefined,
        linearCount: line.length,
        bandLabel: band?.label,
        yLabel,
      });

      expected = { ...data, chart };

      return (
        <>
          <StepLine chart={chart} widths={labelWidths} />
          <Table data={data} comparison={false} />
        </>
      );
    },
    DataTable: ({ props: { columns } }) => {
      const data = project(result, columns, false);
      expected = data;

      return <Table data={data} comparison={false} />;
    },
  };

  const content = renderSpec(nestedToFlat(element), { catalog, components });

  if (content === null) {
    throw new Error("The requested view produced no content.");
  }

  const html = `<!doctype html>${renderToStaticMarkup(
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <title>Query result</title>
        <style>{styles}</style>
      </head>
      <body>
        <main>{content}</main>
        <footer>{result.rows.length} received rows</footer>
      </body>
    </html>
  )}`;

  if (expected === undefined) {
    throw new Error("No view to verify.");
  }

  // Upstream: HTML parsing converts literal CR and CRLF to LF. https://html.spec.whatwg.org/multipage/parsing.html#preprocessing-the-input-stream
  return { html: html.replaceAll("\r", "&#13;"), expected };
};

export const renderView = async (
  result: QueryResult,
  catalog: ViewCatalog,
  element: ViewElement,
  outdir: string
) => {
  const draft = documentFor(result, catalog, element, {
    category: 0,
    value: 0,
    series: 0,
    xTick: 0,
    yTick: 0,
    yTitle: 0,
  });

  const { chart } = draft.expected;

  const { html, expected } =
    chart === undefined
      ? draft
      : documentFor(result, catalog, element, await measureLabels(draft.html));

  const proof = await capture(html, expected);

  const paths = {
    html: path.resolve(outdir, "index.html"),
    png: path.resolve(outdir, "index.png"),
    svg: {
      light: path.resolve(outdir, "light.svg"),
      dark: path.resolve(outdir, "dark.svg"),
    },
  };

  await mkdir(outdir, { recursive: true });

  const files = [
    [paths.html, html],
    [paths.png, new Uint8Array(await proof.png.arrayBuffer())],
    [paths.svg.light, proof.svg.light],
    [paths.svg.dark, proof.svg.dark],
  ] as const;

  const created: string[] = [];

  const written = await Promise.allSettled(
    files.map(async ([file, content]) => {
      await using handle = await open(file, "wx");
      created.push(file);
      await handle.writeFile(content);
    })
  );

  const failure = written.find((write) => write.status === "rejected");

  if (failure) {
    await Promise.all(
      created.map(async (file) => {
        await unlink(file);
      })
    );
    throw failure.reason;
  }

  return {
    ...paths,
    minimumWidth: proof.minimumWidth,
    viewport: { width: proof.width, height: proof.height },
    checks: [
      "table text and alignment",
      "page fit",
      "WCAG 2.2 text contrast (page, light.svg, dark.svg)",
      `SVG text at least ${MIN_TEXT_PX}px when shown at least ${proof.minimumWidth}px wide`,
      ...(expected.chart?.kind === "bar"
        ? ["chart caption and labels", "bar geometry", "bar and axis contrast"]
        : []),
      ...(expected.chart?.kind === "xy"
        ? [
            "series vertices and interpolation on shared numeric axes",
            "axis ranges, series labels and distinct stroke patterns",
            "line and axis contrast (page, light.svg, dark.svg)",
            ...(expected.chart.band
              ? [
                  "band bounds, legend and contrast against background and series",
                ]
              : []),
          ]
        : []),
    ],
    unverified: [
      "upstream completeness and field semantics",
      ...(expected.chart?.kind === "bar" && expected.headers.length === 2
        ? [
            "No unit field bound. Confirm that the measure uses comparable units.",
          ]
        : []),
      ...(expected.chart?.kind === "xy"
        ? ["Confirm axis units and comparability of all y measures upstream."]
        : []),
      ...(expected.chart?.kind === "xy" && expected.chart.band
        ? [
            "Confirm the interval type and level in the band label upstream. Check that the traces do not hide a narrow band.",
          ]
        : []),
      "overall accessibility compliance",
      `readability of SVGs shown narrower than ${proof.minimumWidth}px`,
    ],
  };
};
