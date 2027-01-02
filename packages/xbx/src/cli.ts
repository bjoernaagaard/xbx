#!/usr/bin/env bun
import { BunRuntime, BunServices } from "@effect/platform-bun";
import { Console, Effect, Layer, Schema, Stdio, Stream } from "effect";
import {
  Argument,
  CliConfig,
  CliError,
  CliOutput,
  Command,
  Flag,
  GlobalFlag,
} from "effect/cli";

import { version } from "../package.json";
import { bindCatalog, describeViews, View, viewError } from "./catalog.ts";
import { decodeResult } from "./result.ts";

const failure = (cause: unknown) => new CliError.UserError({ cause });

const readResult = Effect.gen(function* readResult() {
  const io = yield* Stdio.Stdio;

  if (yield* io.stdinIsTerminal) {
    return yield* failure("Pipe a finite JSON result on stdin.");
  }

  const bytes = yield* Stream.limitBytes(io.stdin, 1_048_576, () =>
    Stream.fail(
      new Error("Input exceeds 1 MiB. Project a smaller result upstream.")
    )
  ).pipe(Stream.mkUint8Array, Effect.mapError(failure));

  const result = yield* Effect.try({
    try: () => decodeResult(bytes),
    catch: failure,
  });

  return {
    result,
    sha256: Bun.SHA256.hash(bytes, "hex"),
    catalog: bindCatalog(result),
  };
});

const inspect = Command.make("inspect", {}, () =>
  Effect.gen(function* describeResult() {
    const { result, sha256, catalog } = yield* readResult;
    const { rows, ...facts } = result;

    return yield* Console.log(
      JSON.stringify({
        sha256,
        receivedRows: rows.length,
        ...facts,
        views: describeViews(catalog),
        limits: [
          "Require unique JSON object keys from the producer. Duplicate keys cannot be detected.",
          "Received rows do not establish completeness. Confirm query scope, field roles and units upstream.",
        ],
      })
    );
  })
).pipe(
  Command.withDescription("Inspect a JSON query result on stdin (up to 1 MiB).")
);

const render = Command.make(
  "render",
  {
    view: Argument.FileParse("view", { format: "json" }).pipe(
      Argument.withDescription(
        "JSON file containing sha256 and one element with type and props."
      )
    ),
    outdir: Flag.Directory("outdir").pipe(
      Flag.withDescription(
        "Destination for index.html, index.png, light.svg and dark.svg. Existing files are not replaced."
      )
    ),
  },
  ({ view, outdir }) =>
    Effect.gen(function* drawFigure() {
      const { sha256, element } = yield* Schema.decodeUnknownEffect(View, {
        onExcessProperty: "error",
      })(view).pipe(
        Effect.mapError(() =>
          failure(
            "Expected a view with sha256 and one literal element (type and field-name props only)."
          )
        )
      );

      const source = yield* readResult;

      if (source.sha256 !== sha256) {
        return yield* failure(
          "Input SHA-256 differs from the inspected result. Replay the original bytes."
        );
      }

      if (source.result.coverage === "partial") {
        return yield* failure(
          "Partial result. Resolve pagination upstream before rendering."
        );
      }

      const output = yield* Effect.tryPromise({
        try: async () => {
          const { renderView } = await import("./render.tsx");

          return await renderView(
            source.result,
            source.catalog,
            element,
            outdir
          );
        },
        catch: (error) =>
          failure(error instanceof Error ? viewError(error) : error),
      });

      return yield* Console.log(
        JSON.stringify({
          sha256,
          receivedRows: source.result.rows.length,
          coverage: source.result.coverage,
          ...output,
        })
      );
    })
).pipe(
  Command.withDescription(
    "Render a view file against the same JSON bytes on stdin. Write checked HTML, PNG and light/dark SVGs to --outdir."
  )
);

Command.make("xbx").pipe(
  Command.withSubcommands([inspect, render]),
  Command.run({ version }),
  Effect.provide(
    Layer.mergeAll(
      CliOutput.layerPresenter({
        present: (event) =>
          event._tag === "InvalidInvocation"
            ? Console.error(
                CliOutput.defaultFormatter({ colors: false }).formatErrors(
                  event.errors
                )
              )
            : CliOutput.defaultPresenter.present(event),
      }),
      CliConfig.layer({ builtIns: [GlobalFlag.Help, GlobalFlag.Version] }),
      BunServices.layer
    )
  ),
  BunRuntime.runMain({ disableErrorReporting: true })
);
