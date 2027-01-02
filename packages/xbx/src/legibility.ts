export const CHART_WIDTH = 660;

/** The column, in CSS pixels, that a chart must fit without its text becoming too small. */
export const COLUMN_WIDTH = 600;

/** The smallest text, in CSS pixels, allowed in an embedded chart. WCAG sets no minimum. */
export const MIN_TEXT_PX = 12;

const smallestText = () => {
  const sizes = [...document.querySelectorAll("text, tspan")].flatMap((node) =>
    node.childElementCount === 0 && node.textContent.trim() !== ""
      ? [Number(getComputedStyle(node).fontSize.replace("px", ""))]
      : []
  );

  return {
    size: Math.min(...sizes),
    width: document.documentElement.getBoundingClientRect().width,
  };
};

/** A page that scales an SVG down to fit its column shrinks the text in proportion. */
export const minimumReadableWidth = async (view: Bun.WebView) => {
  const { size, width } = await view.evaluate<ReturnType<typeof smallestText>>(
    `(${smallestText.toString()})()`
  );

  return Math.ceil((width * MIN_TEXT_PX) / size);
};
