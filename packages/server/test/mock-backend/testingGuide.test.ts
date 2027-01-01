import { Assert, Test } from "effect/testing";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import refs from "./fixtures/confect/_generated/refs";
import * as SuiteTestConfect from "./TestConfect";

const setupSnippet = /```ts test\/TestConfect\.ts\n([\s\S]*?)\n```/;

const GuideSetup = Layer.unwrap(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const guide = yield* fs.readFileString(
      path.resolve(
        import.meta.dirname,
        "../../../../apps/docs/guides/testing.mdx",
      ),
    );
    const snippet = setupSnippet.exec(guide)?.[1];
    Assert.defined(
      snippet,
      "The Testing guide has no test/TestConfect.ts snippet",
    );

    const fixtures = path.resolve(import.meta.dirname, "fixtures");
    const app = yield* fs.makeTempDirectoryScoped();
    yield* fs.symlink(
      path.join(fixtures, "confect"),
      path.join(app, "confect"),
    );
    yield* fs.symlink(path.join(fixtures, "convex"), path.join(app, "convex"));
    yield* fs.makeDirectory(path.join(app, "test"));
    const file = path.join(app, "test", "TestConfect.ts");
    yield* fs.writeFileString(file, snippet);

    const url = yield* path.toFileUrl(file);
    const loaded: unknown = yield* Effect.promise(
      () => import(/* @vite-ignore */ url.href),
    );
    return (loaded as typeof SuiteTestConfect).layer;
  }),
).pipe(Layer.provide(NodeServices.layer));

export default Test.root("testingGuide")(function* () {
  yield* Test.suite({ label: "Testing guide", shared: GuideSetup })(
    function* () {
      yield* Test.test("runs functions through the setup snippet's layer")(
        function* () {
          const c = yield* SuiteTestConfect.TestConfect;

          yield* c.mutation(refs.public.groups.notes.insert, { text: "Hello" });
          const notes = yield* c.query(refs.public.groups.notes.list);

          Assert.equals(
            Array.map(notes, (note) => note.text),
            ["Hello"],
          );
        },
      );
    },
  );
});
