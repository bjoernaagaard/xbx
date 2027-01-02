import { selectors } from "./measure.ts";

const sample = (query: typeof selectors) => {
  const root = document.documentElement;
  const paper = root.querySelector(":scope > rect");
  const canvas = paper ? getComputedStyle(paper).fill : "white";

  const paints = new Map<
    string,
    {
      role: string;
      foreground: string;
      background: string;
      opacity: number;
      minimum: number;
    }
  >();

  const inspect = (
    node: Element,
    role: string,
    property: "fill" | "stroke" | "color",
    surface?: string
  ) => {
    const style = getComputedStyle(node);
    const foreground = style[property];
    const size = Number(style.fontSize.replace("px", ""));

    const large =
      size >= 24 || (size >= (14 * 96) / 72 && Number(style.fontWeight) >= 700);

    const minimum = role === "text" && !large ? 4.5 : 3;

    let opacity =
      property === "color" ? 1 : Number(style[`${property}Opacity`]);

    let background = surface ?? "";

    for (
      let parent: Element | null = node;
      parent;
      parent = parent.parentElement
    ) {
      const layer = getComputedStyle(parent);
      opacity *= Number(layer.opacity);

      if (!background && layer.backgroundColor !== "rgba(0, 0, 0, 0)") {
        background = layer.backgroundColor;
      }
    }

    background ||= canvas;
    const paint = { role, foreground, background, opacity, minimum };
    paints.set(JSON.stringify(paint), paint);
  };

  for (const node of root.querySelectorAll(
    "text, tspan, figcaption, caption, th, td, em, footer"
  )) {
    if (node.childElementCount === 0 && node.textContent.trim()) {
      inspect(node, "text", node instanceof SVGElement ? "fill" : "color");
    }
  }

  for (const bar of root.querySelectorAll(query.bar)) {
    if (bar.getBoundingClientRect().width > 0) {
      inspect(bar, "bar", "fill");
    }
  }

  for (const mark of root.querySelectorAll("[data-band]")) {
    inspect(mark, "band", "fill");
  }

  const band = root.querySelector('[data-band="plot"]');

  for (const series of root.querySelectorAll("polyline[data-series]")) {
    inspect(series, "series line", "stroke");

    if (band && series.matches("[data-plot]")) {
      inspect(
        series,
        "series line on band",
        "stroke",
        getComputedStyle(band).fill
      );
    }
  }

  for (const line of root.querySelectorAll(
    `${query.categoryLine}, ${query.valueLine}, ${query.zeroLine}, ${query.tick}, [data-axis]`
  )) {
    inspect(line, "axis or reference line", "stroke");
  }

  return [...paints.values()];
};

// Upstream: MUI rounds luminance to three decimal places before comparison. https://github.com/mui/material-ui/blob/master/packages/mui-system/src/colorManipulator/colorManipulator.js
const linear = (channel: number) =>
  channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;

const luminance = (r: number, g: number, b: number) =>
  0.2126 * linear(r / 255) +
  0.7152 * linear(g / 255) +
  0.0722 * linear(b / 255);

const contrast = ({
  foreground,
  background,
  opacity,
}: ReturnType<typeof sample>[number]) => {
  const ink = Bun.color(foreground, "[rgba]");
  const surface = Bun.color(background, "[rgba]");

  if (!ink || !surface || surface[3] !== 255) {
    return null;
  }

  const alpha = (opacity * ink[3]) / 255;
  const mix = (i: 0 | 1 | 2) => ink[i] * alpha + surface[i] * (1 - alpha);
  const a = luminance(mix(0), mix(1), mix(2));
  const b = luminance(surface[0], surface[1], surface[2]);

  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};

export const contrastProblems = async (view: Bun.WebView, name: string) => {
  const paints = await view.evaluate<ReturnType<typeof sample>>(
    `(${sample.toString()})(${JSON.stringify(selectors)})`
  );

  return paints.flatMap((paint) => {
    const ratio = contrast(paint);

    if (ratio !== null && ratio >= paint.minimum) {
      return [];
    }

    return [
      `${name} ${paint.role} contrast ${ratio === null ? "unknown" : `${ratio.toFixed(2)}:1`} (WCAG minimum ${paint.minimum}:1)`,
    ];
  });
};
