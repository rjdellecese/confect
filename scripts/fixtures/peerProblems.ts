import { deepStrictEqual } from "node:assert";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { graphProblems, Manifest } from "../consumerCompatibility";

const Resolutions = Schema.Record(Schema.String, Schema.String);
export const PeerGraph = Schema.fromJsonString(
  Schema.Struct({
    packages: Schema.Array(
      Schema.Struct({
        manifest: Manifest,
        path: Schema.String,
        resolutions: Resolutions,
      }),
    ),
    rootResolutions: Resolutions,
    directory: Schema.String,
  }),
);

if (import.meta.main) {
  Effect.gen(function* () {
    const graph = yield* Schema.decodeEffect(PeerGraph)(Bun.argv[2]!);
    const before = structuredClone(graph);
    const problems = graphProblems(
      graph.packages,
      [],
      graph.rootResolutions,
      graph.directory,
    );
    deepStrictEqual(graph, before);
    const output = yield* Schema.encodeEffect(
      Schema.fromJsonString(Schema.Unknown),
    )(problems);
    yield* Console.log(output);
  }).pipe(Effect.runSync);
}
