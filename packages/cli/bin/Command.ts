import * as ConfectApp from "@confect/compiler/ConfectApp";
import * as ConvexApp from "@confect/compiler/ConvexApp";
import * as ConvexModules from "@confect/compiler/ConvexModules";
import * as Project from "@confect/compiler/Project";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Match from "effect/Match";
import * as Stream from "effect/Stream";
import { CliError, Command, Flag } from "effect/cli";
import packageMetadata from "../package.json" with { type: "json" };

const diagnostic = (error: ConvexModules.WatchError) =>
  `${error._tag}: ${Match.value(error).pipe(
    Match.tag(
      "ModuleConflictError",
      ({ message }) =>
        `${message} If upgrading, back up your project and move aside only verified legacy Confect output. Keep the Convex SDK and your own modules.`,
    ),
    Match.tag(
      "ModuleReadError",
      ({ absoluteFilePath, position, cause, message }) =>
        position === undefined
          ? message
          : `${absoluteFilePath}:${position.line}:${position.column}: ${cause}`,
    ),
    Match.orElse(({ message }) => message),
  )}`;

const reportReady = Effect.fn("Command.reportReady")(function* ({
  actionOnlySpecsWithContextReuse,
}: Pick<ConvexApp.ConvexApp, "actionOnlySpecsWithContextReuse">) {
  yield* Effect.forEach(
    actionOnlySpecsWithContextReuse,
    (groupSpec) =>
      Console.warn(
        `${groupSpec.logicalModulePath}: experimental_reuseContext has no effect on an actions-only group.`,
      ),
    { discard: true, concurrency: 1 },
  );
  yield* Console.log("Generated files are up-to-date");
});

const generate = Effect.fn("Command.generate")(function* () {
  const project = yield* Project.discover(".", {
    requireConvexFunctionsDirectory: true,
  });
  const confectApp = yield* ConfectApp.fromProject(project);
  const convexApp = yield* Effect.fromResult(
    ConvexApp.fromConfectApp(confectApp),
  );
  const renderedConvexModules = ConvexModules.fromConvexApp(convexApp);
  const writeResult = yield* ConvexModules.write(renderedConvexModules);
  const fileSystem = yield* FileSystem.FileSystem;
  for (const convexModule of renderedConvexModules.modules) {
    if (
      convexModule.role === "schema" &&
      !Array.contains(
        writeResult.writtenFilePaths,
        convexModule.absoluteFilePath,
      )
    ) {
      const now = yield* Effect.map(DateTime.now, DateTime.toDateUtc);
      yield* fileSystem.utimes(convexModule.absoluteFilePath, now, now);
    }
  }
  yield* reportReady(convexApp);
});

const watch = ConvexModules.watch(".").pipe(
  Stream.runForEach((event) =>
    Match.valueTags(event, {
      Failed: ({ error }) => error.pipe(diagnostic, Console.error),
      Ready: reportReady,
    }),
  ),
);

const buildRuntime = Match.value<string | undefined>(process.versions.bun).pipe(
  Match.when(undefined, () => `Node.js ${process.versions.node}`),
  Match.when(Match.defined, (version) => `Bun ${version}`),
  Match.exhaustive,
);

const build = ({ watch: followEdits }: { readonly watch: boolean }) =>
  Console.info(`Confect build runtime: ${buildRuntime}`).pipe(
    Effect.andThen(followEdits ? watch : generate()),
    Effect.mapError((cause) =>
      CliError.UserError.make({ cause, userMessage: diagnostic(cause) }),
    ),
  );

const examples = Command.withExamples([
  {
    command: "pnpm exec confect dev",
    description: "Watch locally with Node.js",
  },
  {
    command: "bunx --bun --no-install confect dev",
    description: "Watch locally with Bun",
  },
]);

const confect = Command.make("confect").pipe(
  Command.withDescription(
    "Generate Confect helpers and Convex modules locally without deploying. The build runtime does not change the runtime of your Convex functions.",
  ),
  Command.withSubcommands([
    Command.make(
      "build",
      {
        target: Flag.Literals("target", ["convex"]),
        watch: Flag.Boolean("watch").pipe(
          Flag.withDefault(false),
          Flag.withDescription("Regenerate on source edits"),
        ),
      },
      build,
    ).pipe(Command.withDescription("Generate a conventional Convex project")),
    Command.make("codegen", {}, () => build({ watch: false })).pipe(
      Command.withDescription("Generate once (build --target convex)"),
    ),
    Command.make("dev", {}, () => build({ watch: true })).pipe(
      Command.withDescription(
        "Generate and watch without deploying (build --target convex --watch)",
      ),
      examples,
    ),
  ]),
  examples,
);

Command.run(confect, { version: packageMetadata.version }).pipe(
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain,
);
