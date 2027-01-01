import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as ChildProcess from "effect/process/ChildProcess";
import { Assert } from "effect/testing";
import { PeerGraph } from "./peerProblems";

export const runConsumerProbe = Effect.fnUntraced(function* (
  file: string,
  ...args: ReadonlyArray<string>
) {
  const path = yield* Path.Path;
  const child = yield* ChildProcess.make("bun", [
    path.join(import.meta.dirname, file),
    ...args,
  ]);
  const [output, exitCode] = yield* Effect.all(
    [child.all.pipe(Stream.decodeText(), Stream.mkString), child.exitCode],
    { concurrency: "unbounded" },
  );
  Assert.strictEquals<number>(exitCode, 0, output);
  return String.trim(output);
}, Effect.scoped);

export const peerProblemsInBun = Effect.fnUntraced(function* (
  graph: typeof PeerGraph.Type,
) {
  const input = yield* Schema.encodeEffect(PeerGraph)(graph);
  const output = yield* runConsumerProbe("peerProblems.ts", input);
  return yield* Schema.decodeEffect(
    Schema.Record(Schema.String, Schema.Unknown).pipe(
      Schema.Array,
      Schema.fromJsonString,
    ),
  )(output);
});
