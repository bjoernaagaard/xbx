import { defineConfig } from "ultracite/bun";
import antiSlop from "ultracite/oxlint/anti-slop";
import core from "ultracite/oxlint/core";
import landmines from "ultracite/oxlint/landmines";

const PACKAGE_SCRIPTS = [
  "fix",
  "typecheck",
  "verify",
  "verify:check",
  "verify:checks",
  "verify:effect-tsgo",
  "verify:fmt",
  "verify:lint",
  "verify:test",
];

export default defineConfig({
  env: core.env,
  extends: [core, landmines, antiSlop],
  ignorePatterns: [
    ...(core.ignorePatterns ?? []),
    "out/**",
    "dist/**",
    "sources/**",
  ],
  jsPlugins: landmines.jsPlugins,
  options: { typeAware: true },
  overrides: [
    {
      files: [
        "packages/*/src/index.ts",
        "packages/*/src/index.tsx",
        "apps/*/src/index.ts",
        "apps/*/src/index.tsx",
      ],
      rules: { "landmines/max-exports-per-module": "off" },
    },
  ],
  rules: {
    "import/no-relative-packages": "error",
    "landmines/max-exports-per-module": ["error", { max: 10 }],
    "landmines/max-file-lines": ["error", { max: 500 }],
    "landmines/max-files-per-directory": ["error", { max: 20 }],
    "landmines/no-comments": [
      "error",
      { allow: ["WARNING", "SAFETY", "Gap", "Upstream"] },
    ],
    "landmines/no-github-scripts": "error",
    "landmines/no-inline-hex-encoding": "error",
    "landmines/no-prefix-cluster": "error",
    "landmines/no-scripts-directory": "error",
    "landmines/package-scripts": ["error", { names: PACKAGE_SCRIPTS }],
    "no-restricted-imports": [
      "error",
      {
        paths: [
          {
            message:
              "Use Bun's built-in CLI and runtime instead of legacy JS tooling.",
            name: "oxlint",
          },
          {
            message:
              "Use Bun's built-in CLI and runtime instead of legacy JS tooling.",
            name: "oxfmt",
          },
          {
            message:
              "Use Bun's built-in CLI and runtime instead of legacy JS tooling.",
            name: "prettier",
          },
          {
            message:
              "Use Bun's built-in CLI and runtime instead of legacy JS tooling.",
            name: "eslint",
          },
          {
            message: "Use bun test instead of vitest.",
            name: "vitest",
          },
          {
            message: "Use bun test instead of jest.",
            name: "jest",
          },
          {
            message: "Use Bun native env loading instead of dotenv.",
            name: "dotenv",
          },
          {
            message: "Use Bun.serve instead of express.",
            name: "express",
          },
          {
            message: "Use bun:sqlite instead of better-sqlite3.",
            name: "better-sqlite3",
          },
          {
            message: "Use Bun native WebSocket instead of ws.",
            name: "ws",
          },
        ],
      },
    ],
  },
});
