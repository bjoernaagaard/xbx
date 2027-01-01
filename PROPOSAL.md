# XBX Proposal (Open Draft)

**Status:** Open architectural draft — repository tooling is prepared; final product workflow shape is intentionally left open for decision.

---

## 1. Motivation: Why `json-render`

Most UI and data-visualization problems happen because presentation is authored in an unconstrained space—arbitrary JSX, arbitrary chart options, raw CSS, and informal prose instructions—and only checked (if ever) after the fact.

[`vercel-labs/json-render`](https://github.com/vercel-labs/json-render) changes that equation. By defining a **closed, typed catalog of components and props**, it turns UI and figures into structured, validated data that can be reasoned about, checked deterministically, and rendered reliably. That directly addresses two core goals:

1. **Drastically reduce ambiguity:** A typed catalog makes entire classes of visual and accessibility mistakes unrepresentable (truncated bar baselines, dual y-axes, rainbow color maps, missing accessible figure titles, unaligned numeric columns) instead of relying on ad-hoc prose guidelines.
2. **Unlock higher-leverage workflows:** Because a `json-render` spec is typed and renderable on demand, the same rule-backed catalog can both **render graspable visual alternatives** when reviewing existing UI and **generate verified figure/dashboard candidates** when starting from unfamiliar data.

---

## 2. Target Workflows (Open Product Scope)

Two primary agent-driven workflows motivate XBX's design (not exhaustive):

### Workflow A — `review`: Inspect existing React UI and propose graspable alternatives

Point a coding agent at a React project folder, route, or Storybook story and ask it to review UI elements and figures against research-backed rules—not only flagging suboptimal choices, but **showing superior alternatives** that a human can grasp immediately.

- **Real-world target stack:** Existing React apps do not author `json-render` specs. Real projects use libraries such as **Plotly**, **AG Grid**, **MUI X** (and internal component libraries built on top of it), Recharts, or custom SVG/HTML.
- **Incremental library adapters (design goal & honest limits):** Running rules against a **neutral figure/table intermediate description** (chart type, fields, scale domains, colors, cardinality, data) aims to let each library plug in incrementally as an additive adapter module without reshaping the rule engine—while explicitly reporting coverage limits and `cantTell` whenever evidence is incomplete:
  - _Plotly:_ exposes documented `graphDiv.data` and `graphDiv.layout` on rendered plot containers (with internal `_fullData`/`_fullLayout` as a promising route to prove for resolved scales).
  - _AG Grid:_ virtualizes rows and columns in the DOM, so DOM inspection alone cannot establish whole-dataset correctness without underlying data or grid API access.
  - Unsupported libraries, custom D3, and `<canvas>` figures report `cantTell` rather than a false pass.
- **Role of `json-render`:** When a better encoding or layout exists, XBX renders a validated, audited **"After" visual preview** via `json-render` side-by-side with the captured **"Before" screenshot** (using the same underlying data) plus a concise explanation of why it is better.

### Workflow B — `create` / `init`: Inspect unfamiliar data and recommend fitting UI

Start a new dashboard or bring an unfamiliar dataset (CSV/JSON) and ask an agent to determine which figures, tables, or KPI layouts fit the data and communicative question.

- **Lossless data profiling:** Read raw data without corrupting identifiers that look numeric (e.g., leading-zero postcodes, years, order IDs), compute objective statistics (cardinality, ranges, missingness, temporal structure, zero-crossing), and surface ambiguous columns as **explicit, confirmable assumptions**.
- **Question-aware recommendations:** Use hard rules to disqualify misleading encodings (e.g., rejecting a pie chart beyond 5 distinct categories) while ranking valid alternatives based on both data shape and the user's question (trend vs. ranking vs. exact lookup vs. distribution).
- **Role of `json-render`:** Render audited candidate figures and dashboard layouts immediately so the user can see and pick a direction, before the agent either embeds `@json-render/react` directly or implements the chosen design in the target project's own React/UI stack.

---

## 3. Shared Technical Architecture (Verified Against Published Packages)

### Core Operating Principle: The Host Owns Facts; the Model Owns Presentation

Stock `@json-render/core` and `@json-render/react/schema` prompts instruct models to invent realistic sample data in `state`. For analytical figures and dashboards, fabricated data is unacceptable.

- Use `defineSchema` keeping the **exact upstream flat-tree shape** (`root`, `elements`, `state`, no extra top-level keys) for full ecosystem compatibility, paired with a **custom `promptTemplate`** that removes all sample-data instructions.
- Pass immutable datasets and field metadata externally via host `state`; require chart/table data props to reference host `$state` pointers and reject model-written `state` or inline fabricated arrays by default.

### Four-Layer Rule Model (Typed UI & Figures)

Rules carry W3C ACT-style metadata, bibliographic provenance (CSL-JSON), evidence requirements, and linked planted negative tests. Rules that prevent flaws in XBX's own catalog components also define detection checks for reviewing external React apps whenever semantic evidence (chart config, live adapter data, or underlying dataset) is available:

| Layer | Enforcement Mechanism | Examples |
| --- | --- | --- |
| **1. Construction** | `z.strictObject` catalog schemas + registry implementations (omitted from prompts; forbidden knobs fail loudly). Paired with neutral-IR detection rules when reviewing external apps. | Zero-based `BarChart` (separate `DotPlot` for zoomed ranges), no dual y-axis, horizontal time axis on `LineChart`, closed CVD-safe palette sets, required trimmed `accessibleTitle` wired to `role="img"` + `<title>`, host-typed `DataTable` numeric right-alignment + `tabular-nums`. |
| **2. Prompt** | Catalog-native component selection guidance compiled into `promptTemplate` by active profile. | Choosing `DotPlot` vs. `BarChart`, `BarChart` vs. `PieChart`, dashboard composition, concise titles. |
| **3. Static** | Raw-spec ownership pass + `evaluateStaticSpec()` full-tree walk (`root`, `children`, `slots`, non-null root, blocking `cantTell` on missing required host data). | `PieChart` distinct category count `<= 5`, realized-cardinality palette CVD separability (`deltaE2000 >= 12` under normal vision + protanopia/deuteranopia/tritanopia via `colorjs.io` + `culori`), verifying table column kinds against host metadata. |
| **4. Audit** | Headless Playwright Chrome + `@axe-core/playwright` + `rbush`/SAT overlap + SVG underlay contrast. | Label collisions, steeply rotated labels (`> 30°`), WCAG 2.2 SVG text contrast (`4.5:1` / `3:1`), horizontal overflow, full category label visibility (no silent truncation), `<canvas>` / uninspectable-figure `cantTell`. |

### Rendering Pipeline (Verified on `@json-render/*` `0.24.0` + Bun `1.5.0`)

- **Chart engine:** Private Vega-Lite → inline SVG compiled in an async Effect pre-pass (`vega-interpreter` with `{ ast: true }`, `labelLimit: 0` to prevent headless Bun label truncation, offline loader, `Effect.acquireRelease` cleanup)—never exposed as an author escape hatch.
- **Sync SSR hand-off:** Store compiled chart SVGs in a render-scoped `WeakMap<object, string>` keyed by each approved node's resolved `props` object, consumed synchronously by `@json-render/react/server` (`materializeSpec`) and `react-dom/server` (`renderToStaticMarkup`).
- **Why not `@json-render/image` (Satori) or `@json-render/react-pdf` in v1:** Satori throws on inline SVG `<text>` and turns HTML text into `<path>` outlines (uninspectable), and `react-pdf` requires an incompatible `Document -> Page` schema and separate registry. Instead, audit the single HTML + inline SVG output in Playwright Chrome and export standalone chart SVG, matching PNG (`page.screenshot()`), and screen-media PDF (`emulateMedia({ media: "screen" })` + `page.pdf()`) from the same pipeline.
- **Curated UI primitives:** Wrap static display/layout primitives (`Card`, `Stack`, `Grid`, `Heading`, `Text`, `Badge`, `Alert`, `KpiCard`) with `z.strictObject` and no unconstrained `className` escape hatch; use our strict `DataTable` instead of untyped tables.
- **Schema hygiene:** Never use `.default(...)` in catalog Zod schemas (unhandled in `0.24.0` `zodToJsonSchema`) and do not rely on `catalog.jsonSchema()` for strict constrained decoding; use SpecStream/JSONL + deterministic validation.

---

## 4. Runtime, Stack, and Prepared Foundation

This repository is prepared with:

- **Runtime & CLI:** Bun `>=1.5.0` (native `bun fmt`, `bun lint`, `bun check`, `bun test`, `bun build`).
- **Effect v4:** `effect` `4.2.3` + `@effect/platform-bun` `4.2.3` pinned together in `workspaces.catalog`, with `@effect/tsgo` `0.81.1` enforcing Effect v4 diagnostics (`outdatedApi`, `floatingEffect`, `leakingRequirements`, `serviceNotAsClass`, `schemaNumber`, `extendsNativeError`) as errors.
- **Zod 4 boundary:** `zod` `4.6.7` is reserved by policy solely for `json-render` authoring schemas (to be enforced mechanically in `oxlint.config.ts` once workspaces are added); Effect 4 `Schema` owns all other data, config, and diagnostic decoding.
- **Quality gates:** Ultracite `8.4.4` (`core` + `anti-slop`), `@interfere/landmines` `0.5.0`, and `.pre-commit-config.yaml` (`pre-commit-hooks` v6.0.0, `Gap`/`Upstream` source-link enforcement across `.ts`/`.tsx`, `bun fmt --check`, `bun lint --deny-warnings`, `bun run verify`).
- **Deferred runtime packages:** Charting/audit/color/geometry libraries (`vega`, `vega-lite`, `vega-interpreter`, `playwright`, `@axe-core/playwright`, `colorjs.io`, `culori`, `rbush`) are intentionally held back until the workspace layout and first vertical slice are finalized.

---

## 5. Open Decisions Before Scaffolding Workspaces

1. **First vertical slice priority:** Start with **`create` (data profiling → recommendation → audited `json-render` preview)**, **`review` + `propose` (live React page audit + Before/After `json-render` preview)**, or a lean slice exercising both?
2. **First chart-library adapter for `review`:** Start with **agent-led source inspection + library-agnostic Playwright DOM/SVG audit**, or include a **Plotly live-DOM adapter** in v1?
3. **Agent vs. in-CLI LLM calls:** Keep the CLI 100% deterministic (letting the calling coding agent own all LLM reasoning and target-repo edits), or also include an optional `effect/ai` `LanguageModel` command for standalone CLI generation?
4. **Initial catalog breadth:** Core figures (`BarChart`, `DotPlot`, `LineChart`, `PieChart`, `ScatterPlot`, `Histogram`, `DataTable`, `KpiCard`) + layout (`FigureFrame`, `Grid`, `Stack`, `Card`), deferring `ChoroplethMap`, `SmallMultiples`, interactivity (`on`/`watch`/`$bindState`), `@json-render/mcp`, and PDF export until the core loop is proven.
