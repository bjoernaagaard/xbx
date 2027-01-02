import { getUnsafe as at } from "effect/Array";

import { selectors } from "./measure.ts";

export const themes = {
  light: {
    paper: "#ffffff",
    ink: "#192637",
    accent: "#246795",
    series: ["#246795", "#b44b12", "#08765b", "#77459e"],
    band: "#8796a5",
    bandSeries: ["#00385f", "#752700", "#004537", "#4a2267"],
    rule: "#dfe5eb",
  },
  dark: {
    paper: "#14181e",
    ink: "#edf3f7",
    accent: "#72bced",
    series: ["#72bced", "#ffab70", "#60dcb4", "#ce9bfa"],
    band: "#596e84",
    bandSeries: ["#a6dcff", "#ffcc99", "#9ff5cb", "#e3c3ff"],
    rule: "#384657",
  },
};

interface Snapshot {
  documents: {
    layout: { text: number[]; styles: number[][]; nodeIndex: number[] };
    nodes: { nodeName: number[]; parentIndex: number[] };
    textBoxes: {
      layoutIndex: number[];
      bounds: [number, number, number, number][];
      start: number[];
      length: number[];
    };
  }[];
  strings: string[];
}

const textLines = async (view: Bun.WebView, chart: boolean) => {
  const { documents, strings } = await view.cdp<Snapshot>(
    "DOMSnapshot.captureSnapshot",
    {
      computedStyles: ["font-size", "font-weight", "font-style"],
    }
  );

  const [page] = documents;

  if (!page) {
    throw new Error("Missing document layout for SVG export.");
  }

  const { layout, nodes, textBoxes } = page;
  const tags = chart ? ["FIGCAPTION"] : ["TH", "TD", "EM"];

  return textBoxes.layoutIndex.flatMap((index, i) => {
    const parent = at(nodes.parentIndex, at(layout.nodeIndex, index));

    if (!tags.includes(at(strings, at(nodes.nodeName, parent)))) {
      return [];
    }

    const start = at(textBoxes.start, i);

    const text = at(strings, at(layout.text, index)).slice(
      start,
      start + at(textBoxes.length, i)
    );

    const [x, y, width, height] = at(textBoxes.bounds, i);
    const styles = at(layout.styles, index);

    if (width === 0) {
      return [];
    }

    return [
      {
        text,
        x,
        y,
        width,
        height,
        size: at(strings, at(styles, 0)),
        weight: at(strings, at(styles, 1)),
        style: at(strings, at(styles, 2)),
      },
    ];
  });
};

const standalone = (
  lines: Awaited<ReturnType<typeof textLines>>,
  query: typeof selectors,
  palettes: typeof themes
) => {
  const namespace = "http://www.w3.org/2000/svg";

  const create = <K extends keyof SVGElementTagNameMap>(
    tag: K,
    attrs: Record<string, string | number>
  ) => {
    const node = document.createElementNS(namespace, tag);

    for (const [name, value] of Object.entries(attrs)) {
      node.setAttribute(name, String(value));
    }

    return node;
  };

  const chart = document.querySelector("figure svg");
  const table = document.querySelector("table");

  if (!table) {
    throw new Error("Missing table for SVG export.");
  }

  const region = (chart ?? table).getBoundingClientRect();
  const caption = document.querySelector("figcaption");
  const padding = 16;

  const top =
    (chart ? caption : table.tHead)?.getBoundingClientRect().top ?? region.top;

  const bounds =
    chart && caption
      ? Array.from(
          chart.querySelectorAll(
            `${query.categoryLabel}, ${query.valueLabel}, ${query.valueLine}`
          ),
          (node) => node.getBoundingClientRect()
        )
      : [region];

  const left = Math.min(...bounds.map((box) => box.left));
  let contentWidth = Math.max(...bounds.map((box) => box.right)) - left;

  for (const line of lines) {
    contentWidth = Math.max(contentWidth, line.x + line.width - region.left);
  }

  const width = Math.ceil(contentWidth + 2 * padding);

  const height = Math.ceil(region.bottom - top + 2 * padding);

  const svg = create("svg", {
    width,
    height,
    viewBox: `0 0 ${width} ${height}`,
    role: "img",
    "aria-labelledby": "title",
    "font-family": "system-ui, sans-serif",
  });

  const title = create("title", { id: "title" });
  title.textContent =
    caption?.textContent ??
    chart?.getAttribute("aria-label") ??
    [...table.querySelectorAll("thead th")]
      .map((cell) => cell.textContent)
      .join(", ");
  const paper = create("rect", { width, height });
  svg.append(title, paper);

  if (chart) {
    const plot = create("g", {
      transform: `translate(${padding + region.left - left} ${padding + region.top - top})`,
    });

    for (const child of chart.children) {
      plot.append(child.cloneNode(true));
    }

    for (const style of plot.querySelectorAll("style")) {
      style.remove();
    }

    svg.append(plot);
  } else {
    for (const row of table.rows) {
      const y = row.getBoundingClientRect().bottom - top + padding;
      svg.append(
        create("line", { x1: padding, x2: width - padding, y1: y, y2: y })
      );
    }
  }

  for (const line of lines) {
    const text = create("text", {
      x: padding + line.x - region.left,
      y: padding + line.y - top + line.height / 2,
      "dominant-baseline": "central",
      "font-size": line.size,
      "font-weight": line.weight,
      "font-style": line.style,
      textLength: line.width,
      lengthAdjust: "spacingAndGlyphs",
      style: "white-space:pre;font-variant-numeric:tabular-nums",
    });

    text.textContent = line.text;
    svg.append(text);
  }

  const paint = (theme: typeof palettes.light) => {
    paper.setAttribute("fill", theme.paper);
    svg.setAttribute("fill", theme.ink);

    for (const bar of svg.querySelectorAll(query.bar)) {
      bar.setAttribute("fill", theme.accent);
    }

    const bands = svg.querySelectorAll("[data-band]");
    const colors = bands.length ? theme.bandSeries : theme.series;

    for (const mark of bands) {
      mark.setAttribute("fill", theme.band);
    }

    for (const mark of svg.querySelectorAll<SVGElement>(
      "polyline[data-series]"
    )) {
      const color = colors[Number(mark.dataset["series"])];

      if (color !== undefined) {
        mark.setAttribute("stroke", color);
      }
    }

    for (const line of svg.querySelectorAll<SVGElement>(
      `line, ${query.zeroLine}`
    )) {
      line.style.stroke = chart ? theme.ink : theme.rule;
      line.setAttribute("shape-rendering", "crispEdges");
    }

    return new XMLSerializer().serializeToString(svg);
  };

  return { light: paint(palettes.light), dark: paint(palettes.dark) };
};

const replaceDocument = (xml: string) => {
  const parsed = new DOMParser().parseFromString(xml, "image/svg+xml");

  if (parsed.querySelector("parsererror")) {
    throw new Error("Invalid standalone SVG.");
  }

  document.documentElement.replaceWith(parsed.documentElement);
};

export const openSvg = async (view: Bun.WebView, xml: string) => {
  await view.evaluate(
    `(${replaceDocument.toString()})(${JSON.stringify(xml)})`
  );
};

export const exportSvg = async (view: Bun.WebView, chart: boolean) => {
  const args = [await textLines(view, chart), selectors, themes];

  return await view.evaluate<ReturnType<typeof standalone>>(
    `(${standalone.toString()})(...${JSON.stringify(args)})`
  );
};
