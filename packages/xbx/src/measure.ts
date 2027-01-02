import { barClasses } from "@mui/x-charts/BarChart";
import { axisClasses } from "@mui/x-charts/ChartsAxis";
import { referenceLineClasses } from "@mui/x-charts/ChartsReferenceLine";

export const selectors = {
  bar: `.${barClasses.element}`,
  tick: `.${axisClasses.tick}`,
  categoryLabel: `.${axisClasses.directionY} .${axisClasses.tickLabel}`,
  categoryLine: `.${axisClasses.directionY} .${axisClasses.line}`,
  valueLabel: `.${axisClasses.directionX} .${axisClasses.tickLabel}`,
  valueLine: `.${axisClasses.directionX} .${axisClasses.line}`,
  zeroLine: `.${referenceLineClasses.vertical} .${referenceLineClasses.line}`,
};

export const measure = (query: typeof selectors) => {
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
    seriesLabels: marks("[data-key]"),
    xTicks: marks('[data-tick="x"]'),
    yTicks: marks('[data-tick="y"]'),
    yTitles: marks('[data-title="y"]'),
    categoryLabels: marks(query.categoryLabel),
    categoryLines: marks(query.categoryLine),
    valueLabels: marks(query.valueLabel),
    valueLines: marks(query.valueLine),
    zeroLines: marks(query.zeroLine),
  };
};

export type Facts = ReturnType<typeof measure>;
