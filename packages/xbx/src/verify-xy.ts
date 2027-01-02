import type { XYPlot } from "./xy.tsx";

const check = ({ x, end, series, xLabel, yLabel }: XYPlot) => {
  const svg = document.querySelector("svg");
  const xAxis = svg?.querySelector('[data-axis="x"]');
  const yAxis = svg?.querySelector('[data-axis="y"]');

  if (
    !svg ||
    !xAxis ||
    !yAxis ||
    document.querySelectorAll("svg").length !== 1
  ) {
    return ["expected one XY plot with two axes"];
  }

  const visibility = { opacityProperty: true, visibilityProperty: true };
  const shown = (node: Element) => node.checkVisibility(visibility);
  const bounds = svg.getBoundingClientRect();
  const { left, right } = xAxis.getBoundingClientRect();
  const { top, bottom } = yAxis.getBoundingClientRect();
  const tolerance = 0.01;
  const near = (a: number, b: number) => Math.abs(a - b) < tolerance;
  const errors: string[] = [];
  const text = [...svg.querySelectorAll("text")];
  const keys = [...svg.querySelectorAll("polyline:not([data-plot])")];
  const labels = [...svg.querySelectorAll("[data-key]")];
  const lines = [...svg.querySelectorAll("polyline[data-plot]")];
  const boxes = [...text, ...keys].map((node) => node.getBoundingClientRect());

  if (
    labels.some((label) => label.getBoundingClientRect().right > bounds.right)
  ) {
    errors.push("shorten the series names to fit the legend");
  }

  if (
    ![svg, xAxis, yAxis, ...text, ...keys, ...lines].every(shown) ||
    svg.querySelector('[data-title="x"]')?.textContent !== xLabel ||
    svg.querySelector('[data-title="y"]')?.textContent !== yLabel ||
    boxes.some(
      (box) =>
        box.width <= 0 ||
        box.left < bounds.left ||
        box.top < bounds.top ||
        box.right > bounds.right ||
        box.bottom > bounds.bottom
    )
  ) {
    errors.push("XY axes or labels missing, hidden or clipped");
  }

  if (
    boxes.some((box, i) =>
      boxes
        .slice(0, i)
        .some(
          (other) =>
            box.left < other.right &&
            box.right > other.left &&
            box.top < other.bottom &&
            box.bottom > other.top
        )
    )
  ) {
    errors.push("XY labels overlap");
  }

  const scale = (axis: string, start: number, stop: number) => {
    const ticks = [...svg.querySelectorAll(`[data-tick="${axis}"]`)];
    const min = Number(ticks[0]?.textContent);
    const max = Number(ticks.at(-1)?.textContent);

    const position = (value: number) =>
      start + ((value - min) / (max - min)) * (stop - start);

    if (
      !(max > min) ||
      ticks.some((tick) => {
        const box = tick.getBoundingClientRect();

        const center =
          axis === "x"
            ? (box.left + box.right) / 2
            : (box.top + box.bottom) / 2;

        return (
          Math.abs(center - position(Number(tick.textContent))) > 1 ||
          !Number.isFinite(Number(tick.textContent))
        );
      })
    ) {
      errors.push(`invalid ${axis} axis range or tick positions`);
    }

    return position;
  };

  const horizontal = scale("x", left, right);
  const vertical = scale("y", bottom, top);

  if (
    lines.length !== series.length ||
    keys.length !== series.length ||
    labels.length !== series.length
  ) {
    return [...errors, "missing XY series or labels"];
  }

  const patterns = new Set<string>();

  const checkSeries = (
    { values, step, label }: XYPlot["series"][number],
    i: number
  ) => {
    const line = lines[i];
    const key = keys[i];
    const name = labels[i];

    if (!(line instanceof SVGPolylineElement && key && name)) {
      errors.push("missing or hidden XY line or key");

      return;
    }

    const style = getComputedStyle(line);
    const sample = getComputedStyle(key);
    patterns.add(style.strokeDasharray);
    const swatch = key.getBoundingClientRect();
    const labelBox = name.getBoundingClientRect();

    if (
      name.textContent !== label ||
      style.strokeDasharray !== sample.strokeDasharray ||
      style.stroke !== sample.stroke ||
      Number(style.strokeWidth.replace("px", "")) < 1 ||
      Number(sample.strokeWidth.replace("px", "")) < 1 ||
      swatch.right >= labelBox.left ||
      swatch.top <= labelBox.top ||
      swatch.top >= labelBox.bottom
    ) {
      errors.push("series label or stroke differs from its key");
    }

    const matrix = line.getScreenCTM();

    const vertices = Array.from(line.points, (point) =>
      point.matrixTransform(matrix ?? undefined)
    );

    const count = step ? 2 * x.length - Number(end === undefined) : x.length;

    const displaced = vertices.some((point, j) => {
      const coordinate = x[step ? Math.ceil(j / 2) : j] ?? end;
      const value = values[step ? Math.floor(j / 2) : j];

      return (
        coordinate === undefined ||
        value === undefined ||
        !near(point.x, horizontal(coordinate)) ||
        !near(point.y, vertical(value)) ||
        point.y < top ||
        point.y > bottom ||
        point.x < left ||
        point.x > right
      );
    });

    if (vertices.length !== count || displaced) {
      errors.push("XY vertices or step jumps differ from the source");
    }
  };

  for (const [i, line] of series.entries()) {
    checkSeries(line, i);
  }

  if (patterns.size !== series.length) {
    errors.push("series need distinct stroke patterns");
  }

  return errors;
};

export const xyProblems = async (view: Bun.WebView, chart: XYPlot) =>
  await view.evaluate<string[]>(
    `(${check.toString()})(${JSON.stringify(chart)})`
  );
