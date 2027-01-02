import type { XYPlot } from "./xy-plot.ts";

const check = ({
  x,
  xKind,
  end,
  series,
  band,
  xLabel,
  yLabel,
  hasQuantity,
}: XYPlot) => {
  const svg = document.querySelector("svg");
  const xAxis = svg?.querySelector('[data-axis="x"]');
  const yAxis = svg?.querySelector('[data-axis="y"]');

  if (
    !svg ||
    !(xAxis instanceof SVGLineElement) ||
    !(yAxis instanceof SVGLineElement) ||
    document.querySelectorAll("svg").length !== 1
  ) {
    return ["expected one XY plot with two axes"];
  }

  const visibility = { opacityProperty: true, visibilityProperty: true };
  const shown = (node: Element) => node.checkVisibility(visibility);
  const tolerance = 0.01;
  const near = (a: number, b: number) => Math.abs(a - b) < tolerance;
  const bounds = svg.getBoundingClientRect();

  const segment = (line: SVGLineElement) => {
    const ctm = line.getScreenCTM() ?? undefined;

    const start = new DOMPoint(
      line.x1.baseVal.value,
      line.y1.baseVal.value
    ).matrixTransform(ctm);

    const stop = new DOMPoint(
      line.x2.baseVal.value,
      line.y2.baseVal.value
    ).matrixTransform(ctm);

    const inside =
      start.x >= bounds.left &&
      start.x <= bounds.right &&
      stop.x >= bounds.left &&
      stop.x <= bounds.right &&
      start.y >= bounds.top &&
      start.y <= bounds.bottom &&
      stop.y >= bounds.top &&
      stop.y <= bounds.bottom;

    return {
      start,
      stop,
      inside,
      stroke: Number(getComputedStyle(line).strokeWidth.replace("px", "")),
    };
  };

  const xSeg = segment(xAxis);
  const ySeg = segment(yAxis);
  const left = xSeg.start.x;
  const right = xSeg.stop.x;
  const bottom = xSeg.start.y;
  const top = ySeg.start.y;
  const errors: string[] = [];
  const text = [...svg.querySelectorAll("text")];

  const keys = [
    ...svg.querySelectorAll('polyline:not([data-plot]), rect[data-band="key"]'),
  ];

  const labels = [...svg.querySelectorAll("[data-key]")];
  const lines = [...svg.querySelectorAll("polyline[data-plot]")];
  const polygons = [...svg.querySelectorAll("polygon")];
  const boxes = [...text, ...keys].map((node) => node.getBoundingClientRect());

  const hasName = () => {
    const direct = svg.getAttribute("aria-label") ?? "";

    if (direct.trim() !== "") {
      return true;
    }

    const id = svg.getAttribute("aria-labelledby") ?? "";

    return (
      id !== "" &&
      (svg.querySelector(`#${CSS.escape(id)}`)?.textContent.trim() ?? "") !== ""
    );
  };

  const axesAligned = () =>
    xSeg.stroke >= 1 &&
    ySeg.stroke >= 1 &&
    xSeg.inside &&
    ySeg.inside &&
    right > left &&
    bottom > top &&
    near(xSeg.start.y, xSeg.stop.y) &&
    near(ySeg.start.x, ySeg.stop.x) &&
    near(ySeg.start.x, left) &&
    near(ySeg.stop.y, bottom);

  const yTitle = svg.querySelector('[data-title="y"]');

  const labelsFit = () =>
    svg.querySelector('[data-title="x"]')?.textContent === xLabel &&
    yTitle?.textContent === yLabel &&
    boxes.every(
      (box) =>
        box.width > 0 &&
        box.left >= bounds.left &&
        box.top >= bounds.top &&
        box.right <= bounds.right &&
        box.bottom <= bounds.bottom
    );

  const checkLabelLengths = () => {
    if (
      hasQuantity &&
      yTitle &&
      yTitle.getBoundingClientRect().height > bottom - top + tolerance
    ) {
      errors.push("shorten yLabel to fit the y axis including its unit");
    }

    if (
      labels.some((label) => label.getBoundingClientRect().right > bounds.right)
    ) {
      errors.push("shorten the series names to fit the legend");
    }
  };

  checkLabelLengths();

  if (
    !hasName() ||
    ![svg, xAxis, yAxis, ...text, ...keys, ...lines, ...polygons].every(
      shown
    ) ||
    !axesAligned() ||
    !labelsFit()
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

  const months = [
    "Jan",
    "Feb",
    "Mar",
    "Apr",
    "May",
    "Jun",
    "Jul",
    "Aug",
    "Sep",
    "Oct",
    "Nov",
    "Dec",
  ];

  const parseDateTick = (raw: string) => {
    let year = Number.NaN;
    let month = 1;
    let day = 1;

    if (/^\d{4}$/u.test(raw)) {
      year = Number(raw);
    } else {
      const monthYear = /^(?<mon>[A-Z][a-z]{2}) (?<year>\d{4})$/u.exec(raw);
      const iso = /^(?<year>\d{4})-(?<month>\d{2})-(?<day>\d{2})$/u.exec(raw);

      if (monthYear?.groups) {
        const index = months.indexOf(monthYear.groups["mon"] ?? "");

        if (index === -1) {
          return Number.NaN;
        }

        year = Number(monthYear.groups["year"]);
        month = index + 1;
      } else if (iso?.groups) {
        year = Number(iso.groups["year"]);
        month = Number(iso.groups["month"]);
        day = Number(iso.groups["day"]);
      } else {
        return Number.NaN;
      }
    }

    const checkDate = new Date(0);
    checkDate.setUTCFullYear(year, month - 1, day);
    checkDate.setUTCHours(0, 0, 0, 0);

    return checkDate.getUTCFullYear() === year &&
      checkDate.getUTCMonth() === month - 1 &&
      checkDate.getUTCDate() === day
      ? checkDate.getTime()
      : Number.NaN;
  };

  const parseTick = (axis: "x" | "y", raw: string) => {
    if (axis === "x" && xKind === "date") {
      return parseDateTick(raw);
    }

    return /^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?(?:[eE][+-]?\d+)?$/u.test(
      raw
    )
      ? Number(raw.replaceAll(",", ""))
      : Number.NaN;
  };

  const scale = (axis: "x" | "y", start: number, stop: number) => {
    const low = Math.min(start, stop);
    const high = Math.max(start, stop);
    const direction = Math.sign(stop - start);
    const axisLine = axis === "x" ? bottom : left;

    const entries = [...svg.querySelectorAll(`[data-tick="${axis}"]`)].map(
      (tick) => {
        const raw = tick.textContent?.trim() ?? "";
        const value = parseTick(axis, raw);

        const mark = tick.parentElement?.querySelector('[data-axis="tick"]');
        const box = tick.getBoundingClientRect();

        const labelCenter =
          axis === "x"
            ? (box.left + box.right) / 2
            : (box.top + box.bottom) / 2;

        if (!(mark instanceof SVGLineElement) || !shown(mark)) {
          return {
            value,
            coord: Number.NaN,
            orthogonal: Number.NaN,
            labelCenter,
            validMark: false,
          };
        }

        const tickSeg = segment(mark);

        const validMark =
          tickSeg.inside &&
          tickSeg.stroke >= 1 &&
          (axis === "x"
            ? near(tickSeg.start.x, tickSeg.stop.x) &&
              tickSeg.stop.y - tickSeg.start.y >= 2
            : near(tickSeg.start.y, tickSeg.stop.y) &&
              tickSeg.start.x - tickSeg.stop.x >= 2);

        return {
          value,
          coord: axis === "x" ? tickSeg.start.x : tickSeg.start.y,
          orthogonal: axis === "x" ? tickSeg.start.y : tickSeg.start.x,
          labelCenter,
          validMark,
        };
      }
    );

    const [first] = entries;
    const last = entries.at(-1);

    const position = (value: number) =>
      first && last
        ? first.coord +
          ((value - first.value) / (last.value - first.value)) *
            (last.coord - first.coord)
        : Number.NaN;

    const valid =
      entries.length >= 2 &&
      first !== undefined &&
      last !== undefined &&
      last.value > first.value &&
      direction * (last.coord - first.coord) > 0 &&
      entries.every((entry, i) => {
        const previous = entries[i - 1];

        return (
          entry.validMark &&
          Number.isFinite(entry.value) &&
          Number.isFinite(entry.coord) &&
          (previous === undefined || entry.value > previous.value) &&
          entry.coord >= low - tolerance &&
          entry.coord <= high + tolerance &&
          near(entry.orthogonal, axisLine) &&
          near(entry.coord, position(entry.value)) &&
          Math.abs(entry.labelCenter - entry.coord) <= 2
        );
      });

    if (!valid) {
      errors.push(`invalid ${axis} axis range or tick positions`);
    }

    return position;
  };

  const horizontal = scale("x", left, right);
  const vertical = scale("y", bottom, top);

  const legendCount = series.length + Number(band !== undefined);

  if (
    lines.length !== series.length ||
    polygons.length !== Number(band !== undefined) ||
    keys.length !== legendCount ||
    labels.length !== legendCount
  ) {
    return [...errors, "missing XY series or labels"];
  }

  const matches = (
    mark: SVGPolylineElement | SVGPolygonElement,
    values: readonly number[],
    step: boolean,
    returning?: readonly number[]
  ) => {
    const matrix = mark.getScreenCTM();

    const vertices = Array.from(mark.points, (point) =>
      point.matrixTransform(matrix ?? undefined)
    );

    const count = step ? 2 * x.length - Number(end === undefined) : x.length;

    const displaced = vertices.some((point, i) => {
      const j = i < count ? i : 2 * count - 1 - i;
      const edge = i < count ? values : returning;
      const coordinate = x[step ? Math.ceil(j / 2) : j] ?? end;
      const value = edge?.[step ? Math.floor(j / 2) : j];

      return (
        coordinate === undefined ||
        value === undefined ||
        !near(point.x, horizontal(coordinate)) ||
        !near(point.y, vertical(value)) ||
        point.y < top - tolerance ||
        point.y > bottom + tolerance ||
        point.x < left - tolerance ||
        point.x > right + tolerance
      );
    });

    return vertices.length === (returning ? 2 * count : count) && !displaced;
  };

  const checkBand = () => {
    if (!band) {
      return;
    }

    const [polygon] = polygons;
    const key = keys.at(-1);
    const name = labels.at(-1);

    if (
      !polygon ||
      polygon.dataset["band"] !== "plot" ||
      !(key instanceof SVGRectElement) ||
      !name
    ) {
      errors.push("missing band or key");

      return;
    }

    if (!matches(polygon, band.upper, band.step, band.lower)) {
      errors.push("band vertices differ from the source bounds");
    }

    const swatch = key.getBoundingClientRect();
    const labelBox = name.getBoundingClientRect();

    if (
      name.textContent !== band.label ||
      getComputedStyle(polygon).fill !== getComputedStyle(key).fill ||
      swatch.height < 1 ||
      swatch.right >= labelBox.left ||
      swatch.top <= labelBox.top ||
      swatch.bottom >= labelBox.bottom
    ) {
      errors.push("band label or fill differs from its key");
    }
  };

  checkBand();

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

    if (!matches(line, values, step)) {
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
