# xbx

xbx turns a JSON result from a database or API into a bar chart, a line chart or a table. You or your agent choose the columns. xbx reads the values from the result, checks the figure in Chrome and saves light and dark SVGs, a PNG and an offline HTML page.

![Installed solar capacity in eight states. California has 4,395 MW, followed by Arizona with 1,078 MW.](https://raw.githubusercontent.com/bjoernaagaard/xbx/main/docs/solar-capacity.png)

## Install

xbx needs [Bun](https://bun.com) 1.5 and Google Chrome. It doesn't run on Node.js.

```sh
bun add --global @dynd/xbx
```

## Use

Save your query result as JSON and inspect it:

```sh
xbx inspect < result.json
```

The response lists the columns, the views you can draw and the `sha256` fingerprint of the result. Put the fingerprint and your choice of columns in `view.json`:

```json
{
  "sha256": "<sha256 from inspect>",
  "element": {
    "type": "BarComparison",
    "props": { "category": "State", "measure": "Installed Capacity (MW)" }
  }
}
```

For a numeric or ISO `YYYY-MM-DD` date x axis, choose `StepLine` instead. For example, use `"props": {"x":"Time (s)","line":["Reading (V)"],"step":["Limit (V)"]}` to compare a reading with a limit that changes in steps. Order rows by increasing x and give all measures the same unit. Give `yLabel` the quantity name without a unit. Add `"yLabel":"Voltage"` to show `Voltage (V)` on the axis and omit `(V)` from the legend.

To shade a confidence interval, add `"band":{"lower":"Low (V)","upper":"High (V)","label":"95% confidence interval"}`. Choose two additional measures in the same unit, with the lower value no greater than the upper in every row. The band follows straight segments with `line` and steps with `step` alone. Both columns stay in the report table.

Then render the same result:

```sh
xbx render view.json --outdir report < result.json
```

The response lists `html` and `png` for the full report and `svg.light` and `svg.dark` for the standalone figure. Embed `report/light.svg` and `report/dark.svg` with the matching theme, at least `minimumWidth` pixels wide so that the text stays readable. Read `checks` and `unverified` before sharing the figure.

See the [full guide](https://github.com/bjoernaagaard/xbx#readme) for tables, accepted input, reviewing React charts and troubleshooting.

## License

MIT
