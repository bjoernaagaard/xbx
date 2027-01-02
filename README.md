# xbx

xbx turns a JSON result from a database or API into a bar chart, a line chart or a table. You or your agent choose the columns. xbx reads the values from the result, checks the figure in Chrome and saves light and dark SVGs, a PNG and an offline HTML page.

[Install](#install) · [Try the example](#try-the-example) · [Use your own data](#use-your-own-data) · [Review a React chart](#review-a-react-chart) · [Troubleshooting](#troubleshooting)

## Install

xbx is on npm as [`@dynd/xbx`](https://www.npmjs.com/package/@dynd/xbx). It needs Bun 1.5 and Google Chrome.

```sh
bun add --global @dynd/xbx
```

You can then run `xbx` in any folder. The commands below use `bun xbx`, which runs the copy in this repository.

## Try the example

Which of these eight states has the most installed solar capacity? The [data file](packages/xbx/test/fixtures/review/solar.json) has one row per state. The [view file](docs/solar.view.json) tells xbx to label each bar with `State` and use `Installed Capacity (MW)` for its length.

Use Bun 1.5 and Google Chrome. Run these commands from the root of this repository:

```sh
bun install
bun xbx render docs/solar.view.json --outdir out/solar \
  < packages/xbx/test/fixtures/review/solar.json
```

Open `out/solar/index.png`. California leads with 4,395 MW. For a closer comparison, look at the table below the bars: New Mexico has 261 MW and Nevada has 238 MW. `out/solar/index.html` contains the same chart and a table you can copy from.

![Installed solar capacity in eight states. California has 4,395 MW, followed by Arizona with 1,078 MW.](docs/solar-capacity.png)

[Source and license for the solar data](packages/xbx/test/fixtures/review/solar.LICENSE)

## Use your own data

### 1. Inspect the result

Run your query once and check that it succeeded. Save the [JSON result](#accepted-input) unchanged. The example uses `out/result.json` in the folder from the first chart. If you saved the file elsewhere, use its path after `<` in both commands.

```sh
bun xbx inspect < out/result.json
```

`inspect` reports what arrived without printing the rows. Check `receivedRows` against the query. If `coverage` is `partial`, fetch the remaining pages first. If it's `unknown`, check for missing pages yourself. A matching count alone doesn't prove the result is complete.

Read `columns` for names, types and missing values. `views` lists which charts and tables are available and which columns each accepts. Use the question to guide your choice. A customer ID may be a number, but a longer bar for a larger ID would tell you little. If you can’t tell what a column measures, ask before plotting it.

### 2. Choose a chart or table

Save one view as `out/view.json`. Set `sha256` to the fingerprint from `inspect` so xbx can tell if the data changes. In `element`, set `type` to the view you want and `props` to the column names it should use.

To compare one quantity, use `BarComparison`. Copy the [bar chart example](docs/solar.view.json) and replace the fingerprint and column names:

- `category` labels each bar. Choose a distinct, nonblank label per row. If each state appears once per month, select one month or group the rows in your query first.
- `measure` sets the bar length. Choose a column with a number in every row and a common unit.
- `unit` names a column with the same unit in every row. For example, use `"unit": "currency"` if the `currency` column contains `EUR` throughout. Omit `unit` when the measure name already includes it, as in `Installed Capacity (MW)`.

To compare quantities along a numeric axis, use `StepLine`. For example, a sensor reading changes continuously, but its limit stays fixed until someone sets a new one. Use this `element` with the fingerprint from `inspect`:

```json
{
  "type": "StepLine",
  "props": {
    "x": "Time (s)",
    "line": ["Reading (V)"],
    "step": ["Limit (V)"]
  }
}
```

- Supply at least two rows in strictly increasing `x` order, either numbers or ISO `YYYY-MM-DD` calendar dates. Unequal gaps in `x` produce unequal distances on the chart.
- Choose one to four distinct measures. `line` joins consecutive points with straight segments. `step` holds each value until the next `x`, then jumps vertically. Both stop at the last `x`. Omit either list if you don't need it.
- If each row covers an interval, use `step` alone and bind both boundaries, for example `{"x":"Start (s)","xEnd":"End (s)","step":["Low (V)","High (V)"]}`. Each end must be greater than its start and equal the next start, with the same kind (both numbers or both dates) and unit. The last step extends to the last end.
- Include units in column names. xbx treats a final `(unit)` as the unit. The two interval columns must agree, as must all measures on the shared y axis. For unitless measures, omit the suffix on all of them. Check the units upstream: xbx compares names, not quantities.
- Give `yLabel` the quantity name without a unit. Set `"yLabel": "Voltage"` to show `Voltage (V)` on the y axis and `Reading` and `Limit` in the legend. Without `yLabel`, the axis shows the unit (or `Value`) and the legend keeps the full names. Table headers always keep the full names.
- To shade an interval, add `"band": {"lower":"Low (V)","upper":"High (V)","label":"90% prediction interval"}`. Supply two additional measures with the same unit as the traces. Each row must have finite bounds with `lower <= upper`. The edges join points with straight segments if you select any `line`; with `step` alone they follow the steps, including `xEnd`. One legend key identifies the band. Both columns remain in the table.
- The companion report page caps at Chrome's 16,384 px capture height (about 410 rows with a table). For longer series, resample or aggregate upstream.

To look up several values together, use `DataTable`. Here's a second view of the same solar data:

```json
{
  "sha256": "ef764fceb0770297edd1cdf84ce89b294109c9e5a89025ddd9cf67418471172d",
  "element": {
    "type": "DataTable",
    "props": {
      "columns": ["State", "Installed Capacity (MW)", "Generation (GWh)"]
    }
  }
}
```

List each column once, in display order. xbx keeps the row order, exact numbers and line breaks in the table. It shows nulls as italic `NULL` and puts chart labels on one line.

### 3. Render the same result

Pass the view file by name and send the original rows to `render` through `<`.

```sh
bun xbx render out/view.json --outdir out/report < out/result.json
```

Open the `png` and `html` paths in the response for the full report. For a standalone figure, use `svg.light` (`light.svg`) or `svg.dark` (`dark.svg`). Both SVGs have an opaque background and need no scripts or external styles. Both charts keep the exact values in the report table. `DataTable` exports the selected columns and rows.

Read `checks` and `unverified` before sharing. xbx checks table text, numeric alignment and page fit. For bars it also checks the caption, labels, zero line, direction and length. For lines and steps it checks the vertices against the numbered axes, vertical jumps, series names, stroke patterns and label spacing. The y axis shows its range and need not start at zero. On the page and in each SVG, xbx checks [WCAG 2.2 text contrast](https://www.w3.org/TR/WCAG22/#contrast-minimum) against the background (4.5:1, or 3:1 for large text) and [non-text contrast](https://www.w3.org/TR/WCAG22/#non-text-contrast) for bars, series lines, bands, axes and the zero line (3:1), including lines against the band. Provide alternative text. These checks do not establish full accessibility compliance.

When a page scales an SVG down to fit a column, its text shrinks too. `minimumWidth` is the narrowest width, in CSS pixels, at which all text in the SVGs is still at least 12 px. xbx measures the labels in Chrome and lays out every chart so that it stays readable in a 600 px column. A wide table may need more room: compare its `minimumWidth` with your page, and select fewer columns if it doesn't fit. WCAG sets no minimum text size. The 12 px limit is a choice made in xbx.

For example, in a Sphinx page using `pydata_sphinx_theme`, let the page's theme select the image:

```rst
.. image:: report/light.svg
   :class: only-light
   :alt: California leads the eight states with 4,395 MW of installed solar capacity.

.. image:: report/dark.svg
   :class: only-dark
   :alt: California leads the eight states with 4,395 MW of installed solar capacity.
```

If you're automating this, check the exit status first. On success, `inspect` and `render` each write one JSON object to standard output. On failure, they exit nonzero and explain why on standard error.

## Review a React chart

Look at California in this [React Plotly chart](packages/xbx/test/fixtures/review/before.tsx). The orange point almost touches the top of the blue bar. The bar reads 4,395 MW on the left axis. The point reads 10,826 GWh on the right. Their apparent match depends on where the axes start and end.

![Solar capacity and generation overlaid on two scales. The left axis starts at zero while the right starts below zero.](docs/solar-plotly.png)

To find charts like this, run Bun's linter. Replace the last path with your React file or source directory to scan your own project.

```sh
bun lint --no-script -c packages/xbx/lint/review.json \
  --disable-nested-config --no-inline-config --format json \
  packages/xbx/test/fixtures/review/before.tsx
```

The example returns two warnings: `yaxis: "y2"` puts the line on a second axis and `overlaying: "y"` puts both axes on the same plot.

Check `number_of_files` and `diagnostics` even if the command succeeds. The rule only sees settings written directly in the source. It can't check values supplied at runtime, drawings on a canvas or rows a grid hasn't displayed.

Open the chart and compare the scales. If the overlap misleads, show each measure separately, using the same rows in the same order. If you can't get the source data, report the issue without guessing values from the picture.

To see the example before and after, run `bun test ./packages/xbx/test/review.test.ts`. Open `before.png`, `after-capacity/index.png` and `after-generation/index.png` in the new `packages/xbx/out/review-*` folder.

## Accepted input

Supply one UTF-8 JSON result of at most 1 MiB. Ask your client for JSON rather than CSV or a formatted terminal table. xbx accepts two forms:

- **An array of records** with the same keys in each row, like the [solar data](packages/xbx/test/fixtures/review/solar.json).
- **A table** with named, typed columns, rows in column order and the count reported by the query. Here are two rows from the same data:

```json
{
  "columns": [
    { "name": "State", "type": "TEXT" },
    { "name": "Installed Capacity (MW)", "type": "INTEGER" }
  ],
  "dataset": [
    ["California", 4395],
    ["Arizona", 1078]
  ],
  "count": 2
}
```

Cells can contain strings, numbers, booleans or `null`. Use strings for IDs such as `"001"`. Give columns unique names in the query: JSON parsing can silently discard duplicate keys.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| Empty input | Check whether the query succeeded. `[]` means no rows. An empty stream isn't JSON. |
| SHA-256 mismatch | Reuse the saved result. Even adding a newline changes the fingerprint. If you changed the data, inspect it again and update the view. |
| Labels overlap or are cut off | Shorten the labels in your query. A bar chart has room for about 60 characters per label. Otherwise use a table. |
| A bar is too short to see | Use a table. If the page exceeds 16,384 pixels in height, narrow the query. |
| A file already exists | Choose a new `--outdir`. xbx won't replace any of the four files. |

Run `bun verify` to check formatting, lint, types and all tests.

## Release a new version

Raise the version in your pull request:

```sh
(cd packages/xbx && bun pm version patch --no-git-tag-version) && bun install
```

Use `minor` or `major` instead of `patch` for larger changes. When the pull request is merged, GitHub Actions runs all checks, publishes the version to npm and creates a GitHub release. Merges that keep the same version publish nothing.
