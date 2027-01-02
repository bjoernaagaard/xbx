import { beforeAll, describe, expect, test } from "bun:test";

import { capture } from "./verify.ts";
import type { ExpectedView } from "./verify.ts";

const AXIS_LEFT = 350;
const AXIS_WIDTH = 670;
const BAND = 32;

const view = (values: readonly number[]) => {
  const labels = values.map((_, i) => `Area ${i + 1}`);

  return {
    headers: ["Area", "Price (EUR)"],
    rows: labels.map((label, i) => [label, String(values[i])]),
    numeric: [false, true],
    chart: { labels, values, caption: "Price (EUR) by Area" },
  } satisfies ExpectedView;
};

const figure = ({
  labels,
  values,
  caption,
}: ReturnType<typeof view>["chart"]) => {
  const low = Math.min(0, ...values);
  const span = Math.max(0, ...values) - low;

  const x = (value: number) =>
    AXIS_LEFT +
    (span === 0 ? AXIS_WIDTH / 2 : ((value - low) / span) * AXIS_WIDTH);

  const bottom = values.length * BAND;

  const bars = values.map((value, i) => {
    const [start = 0, end = 0] = [x(0), x(value)]
      .map(Math.round)
      .toSorted((a, b) => a - b);

    return `<rect class="MuiBarChart-element" x="${start}" y="${i * BAND + 3}" width="${end - start}" height="26" fill="#246795"></rect>`;
  });

  const categories = labels.map(
    (label, i) =>
      `<text class="MuiChartsAxis-tickLabel" x="342" y="${i * BAND + 16}" text-anchor="end" dominant-baseline="central"><tspan>${label}</tspan></text>`
  );

  const ticks = (span === 0 ? [0] : [low, low + span]).map(
    (value) =>
      `<text class="MuiChartsAxis-tickLabel" x="${x(value)}" y="${bottom + 20}" text-anchor="middle"><tspan>${value}</tspan></text>`
  );

  return `<figure><figcaption id="caption">${caption}</figcaption><div role="img" aria-labelledby="caption"><svg width="1050" height="${bottom + 40}" font-size="12">
<g class="bars">${bars.join("")}</g>
<g class="MuiChartsAxis-directionX"><line class="MuiChartsAxis-line" x1="350" x2="1020" y1="${bottom}" y2="${bottom}" stroke="black"></line>${ticks.join("")}</g>
<g class="MuiChartsAxis-directionY"><line class="MuiChartsAxis-line" x1="350" x2="350" y1="0" y2="${bottom}" stroke="black"></line>${categories.join("")}</g>
<g class="MuiChartsReferenceLine-vertical"><path class="MuiChartsReferenceLine-line" d="M ${x(0)} 0 l 0 ${bottom}" stroke="black"></path></g>
</svg></div></figure>`;
};

const page = ({ headers, rows, numeric, chart }: ExpectedView, graph = "") => {
  const style = (i: number) => (numeric[i] === true ? ' class="numeric"' : "");

  const head = headers.map(
    (name, i) => `<th scope="col"${style(i)}>${name}</th>`
  );

  const body = rows.map((row) => {
    const cells = row.map((cell, i) =>
      chart !== undefined && i === 0
        ? `<th scope="row">${cell}</th>`
        : `<td${style(i)}>${cell}</td>`
    );

    return `<tr>${cells.join("")}</tr>`;
  });

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Result</title><style>
body{margin:24px;font:16px sans-serif}figure{margin:0}table{width:100%;border-collapse:collapse}
th,td{text-align:left;padding:8px}.numeric{text-align:right;font-variant-numeric:tabular-nums}
</style></head><body>${graph}<table><thead><tr>${head.join("")}</tr></thead><tbody>${body.join("")}</tbody></table></body></html>`;
};

const signed = view([-20, 0, 50]);
const signedPage = page(signed, figure(signed.chart));

const broken = async (from: string, to: string) => {
  expect(signedPage).toContain(from);

  return await capture(signedPage.replace(from, to), signed);
};

test("the unmodified signed chart passes before fault injection", async () => {
  const proof = await capture(signedPage, signed);
  expect(proof.width).toBe(1100);
});

describe("WCAG 2.2 contrast", () => {
  test.each([
    [
      "a tick just below 4.5:1",
      "<tspan>Area 1",
      '<tspan fill="#777">Area 1',
      "text contrast 4.48:1",
    ],
    [
      "a translucent label group",
      'class="MuiChartsAxis-directionY"',
      'class="MuiChartsAxis-directionY" opacity="0.3"',
      "text contrast",
    ],
    ["a faint nonzero bar", "#246795", "#aaa", "bar contrast"],
    [
      "a faint zero line",
      'd="M 541',
      'stroke-opacity="0.2" d="M 541',
      "reference line contrast",
    ],
    [
      "a dark header on its own dark surface",
      'scope="col"',
      'style="background:#192637;color:#22364a" scope="col"',
      "text contrast",
    ],
    [
      "a dark-on-dark label in the export alone",
      "<tspan>Area 1",
      '<tspan fill="#14181e">Area 1',
      "dark.svg text contrast 1.00:1",
    ],
  ])("rejects %s", async (_, from, to, message) => {
    await expect(broken(from, to)).rejects.toThrow(message);
  });

  test("accepts 3:1 for large text and 4.5:1 for ordinary text", async () => {
    const html = signedPage
      .replace(
        "<figcaption ",
        '<figcaption style="font: bold 19px sans-serif;color:#888" '
      )
      .replace('scope="col"', 'style="color:#767676" scope="col"');

    const proof = await capture(html, signed);
    expect(proof.width).toBe(1100);
  });
});

describe("text size in a documentation column", () => {
  test("rejects a chart with one label below 12px at 600px", async () => {
    await expect(
      broken("<tspan>Area 1", '<tspan font-size="12">Area 1')
    ).rejects.toThrow(
      /light\.svg text falls below 12px.*dark\.svg text falls/u
    );
  });

  test("reports the width a table needs without rejecting it", async () => {
    const headers = Array.from({ length: 9 }, (_, i) => `Wide column ${i}`);

    const wide = {
      headers,
      rows: [headers],
      numeric: headers.map(() => false),
    };

    const proof = await capture(page(wide), wide);
    expect(proof.minimumWidth).toBeGreaterThan(600);
  });
});

describe("rejected charts", () => {
  test.each([
    ["a shortened bar", 'width="479"', 'width="470"', "bars do not match"],
    ["a reversed bar", 'x="350" y="3"', 'x="541" y="3"', "bars do not match"],
    ["a missing bar", "MuiBarChart-element", "gone", "2 bars, expected 3"],
    ["a transparent bar", "#246795", "none", "bars are hidden"],
    [
      "a clipped bar",
      'class="bars"',
      'style="clip-path:inset(0 40px 0 0)"',
      "bars are hidden or clipped",
    ],
    ["a moved zero line", "M 541", "M 560", "not at zero"],
    ["a wrong category", "<tspan>Area 2", "<tspan>Area 9", "category labels"],
    [
      "a zero-width label",
      "<tspan>Area 1",
      "<tspan>\u200B",
      "labels are hidden or clipped",
    ],
    ["overlapping labels", 'y="48"', 'y="18"', "labels overlap"],
    ["a hidden chart", 'role="img"', 'role="img" style="opacity:0"', "hidden"],
    ["an unnamed chart", 'labelledby="caption"', 'labelledby="x"', "not named"],
    ["a wrong caption", ">Price (EUR) by", ">Cost by", "caption is wrong"],
  ])("rejects %s", async (_, from, to, message) => {
    await expect(broken(from, to)).rejects.toThrow(message);
  });

  test("rejects a missing or unexpected chart", async () => {
    await expect(capture(page(signed), signed)).rejects.toThrow(
      "expected one captioned chart"
    );

    const { chart: _, ...tableOnly } = signed;

    await expect(capture(signedPage, tableOnly)).rejects.toThrow(
      "only a table was expected"
    );
  });
});

describe("rejected pages", () => {
  test.each([
    ["a changed cell", ">-20</td>", ">-20.0</td>", "table row 1 differs"],
    ["a changed header", ">Area</th>", ">Zone</th>", "headers differ"],
    ["an unscoped header", 'scope="col"', "", "lacks scope=col"],
    ["an unscoped category", 'scope="row"', "", "lacks scope=row"],
    ["left-aligned numbers", 'td class="numeric"', "td", "not right-aligned"],
    [
      "a hidden cell",
      ">50</td>",
      ' style="opacity:0">50</td>',
      "cells are hidden",
    ],
    ["a wide page", "width:100%", "width:1200px", "over the 1100px viewport"],
    [
      "a table cut off by its container",
      "table{width:100%",
      "body{overflow:hidden;width:600px}html{overflow:auto}table{width:900px",
      "hidden or clipped",
    ],
    ["a script", "</body>", "<script>1</script></body>", "contains scripts"],
    [
      "an external resource",
      "</body>",
      '<img src="http://127.0.0.1:9/x.png"></body>',
      "external resources",
    ],
  ])("rejects %s", async (_, from, to, message) => {
    await expect(broken(from, to)).rejects.toThrow(message);
  });

  test("rejects a page taller than Chrome can capture", async () => {
    const rows = Array.from({ length: 600 }, (_, i) => [String(i)]);
    const tall = { headers: ["Id"], rows, numeric: [true] };

    await expect(capture(page(tall), tall)).rejects.toThrow("at most 16384px");
  });
});

describe("a browser that cannot start", () => {
  const result = { success: true, stderr: "" };

  beforeAll(() => {
    const { success, stderr } = Bun.spawnSync(
      [
        process.execPath,
        "-e",
        `import { capture } from ${JSON.stringify(import.meta.resolve("./verify.ts"))};
await capture("", { headers: [], rows: [], numeric: [] });`,
      ],
      { env: { ...process.env, BUN_CHROME_PATH: "/nonexistent" } }
    );

    result.success = success;
    result.stderr = stderr.toString();
  });

  test("is an error", () => {
    expect(result.success).toBe(false);
    expect(result.stderr).toContain("Failed to spawn Chrome");
  });
});
