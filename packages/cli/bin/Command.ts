import type * as Artifact from "@confect/bundle/Artifact";
import * as ConfectApp from "@confect/compiler/ConfectApp";
import * as ConvexApp from "@confect/compiler/ConvexApp";
import * as ConvexModules from "@confect/compiler/ConvexModules";
import * as Project from "@confect/compiler/Project";
import type * as Deployment from "@confect/deploy/Deployment";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { CliError, Command, Flag } from "effect/cli";
import packageMetadata from "../package.json" with { type: "json" };

type Failure =
  | ConvexModules.WatchError
  | Deployment.BuildAndPushError
  | Artifact.DecodeError;

const diagnosticMessage = (error: Failure) =>
  Match.value(error).pipe(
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
    Match.tag("InvalidArtifactError", ({ section, message }) =>
      section === "encoding"
        ? "Invalid artifact encoding. Supply the original UTF-8 file."
        : message,
    ),
    Match.tag("InvalidTargetError", ({ field }) =>
      field === "url"
        ? "Use an HTTPS origin (HTTP only on loopback) without credentials, path, query or fragment."
        : "Set CONFECT_DEPLOY_KEY to a valid deploy or admin key.",
    ),
    Match.tag(
      "RequestRejectedError",
      ({ message }) =>
        `${message}. Check the deployment URL, key and deployment logs.`,
    ),
    Match.tag(
      "SchemaValidationError",
      ({ message }) =>
        `${message}. Check the deployment logs for incompatible data.`,
    ),
    Match.tag("InvalidResponseError", (failure) =>
      "stage" in failure && failure.stage === "start"
        ? `${failure.message}. Check backend compatibility and whether a deployment variable is named "__proto__".`
        : failure.message,
    ),
    Match.orElse(({ message }) => message),
  );

const diagnostic = (error: Failure) =>
  `${error._tag}: ${diagnosticMessage(error)}`;

const userError = (userMessage: string) =>
  CliError.UserError.make({ cause: userMessage, userMessage });

const reportFailure = (cause: Failure) =>
  CliError.UserError.make({ cause, userMessage: diagnostic(cause) });

const directWatchDiagnostic = (error: Deployment.BuildAndPushError) =>
  `${error._tag}: ${Match.value(error).pipe(
    Match.tag(
      "ModuleReadError",
      "ImportError",
      ({ absoluteFilePath, position }) =>
        `${absoluteFilePath}${position === undefined ? "" : `:${position.line}:${position.column}`}: Check the module and its imports.`,
    ),
    Match.tag("ModuleBuildError", ({ diagnostics: [{ location }] }) =>
      location === null
        ? "Check the deployment inputs."
        : `${location.file}:${location.line}:${location.column + 1}: Check the module and its imports.`,
    ),
    Match.tag(
      "ApplicationDefinitionError",
      ({ applicationDefinitionSource }) =>
        `Check ${applicationDefinitionSource.absoluteFilePath}.`,
    ),
    Match.tag(
      "ImplLoadError",
      ({ groupImpl }) => `Check ${groupImpl.absoluteFilePath}.`,
    ),
    Match.tag(
      "InvalidMiddlewareError",
      ({ groupSpec }) => `Check ${groupSpec.absoluteFilePath}.`,
    ),
    Match.tag(
      "InvalidConfigurationError",
      ({ convexConfigurationFilePath }) =>
        `Check ${convexConfigurationFilePath}.`,
    ),
    Match.tag("InvalidResponseError", (failure) =>
      "stage" in failure
        ? diagnosticMessage(failure)
        : "Check the evaluation worker.",
    ),
    Match.tag(
      "WorkerError",
      "RefsLoadError",
      "BundlerError",
      () => "Check the project inputs and installed dependencies.",
    ),
    Match.orElse(diagnosticMessage),
  )}`;

const reportCommit = ({ digest }: Deployment.Commit) =>
  Console.log(`Committed artifact ${digest}`);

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

const reportRuntime = Console.info(`Confect build runtime: ${buildRuntime}`);

const generateConvex = (followEdits: boolean) =>
  reportRuntime.pipe(
    Effect.andThen(followEdits ? watch : generate()),
    Effect.mapError(reportFailure),
  );

const generateHelpers = Effect.fn("Command.generateHelpers")(function* () {
  yield* reportRuntime;
  const project = yield* Project.discover(".");
  const confectApp = yield* ConfectApp.fromProjectForBundle(project);
  const convexApp = yield* Effect.fromResult(
    ConvexApp.fromConfectApp(confectApp),
  );
  yield* ConvexModules.writeHelpers(convexApp);
  yield* reportReady(convexApp);
}, Effect.mapError(reportFailure));

const ArtifactOutputPath = Schema.String.pipe(
  Schema.brand("@confect/cli/ArtifactOutputPath"),
);
const ArtifactInputPath = Schema.String.pipe(
  Schema.brand("@confect/cli/ArtifactInputPath"),
);
const DeploymentUrl = Schema.String.pipe(
  Schema.brand("@confect/cli/DeploymentUrl"),
);

const saveArtifact = Effect.fn("Command.saveArtifact")(function* (
  outputPath: typeof ArtifactOutputPath.Type,
) {
  yield* reportRuntime;
  const { Artifact, ProjectBundle } = yield* Effect.promise(
    () => import("@confect/bundle"),
  );
  const artifact = yield* Project.discover(".").pipe(
    Effect.flatMap(ProjectBundle.fromProject),
    Effect.flatMap(Artifact.fromProjectBundle),
    Effect.mapError(reportFailure),
  );
  const artifactBytes = yield* Artifact.encode(artifact).pipe(
    Effect.mapError(reportFailure),
  );
  const fileSystem = yield* FileSystem.FileSystem;
  yield* fileSystem
    .writeFile(outputPath, artifactBytes, {
      flag: "wx",
      mode: 0o600,
    })
    .pipe(
      Effect.mapError(() =>
        userError(
          "Cannot create artifact. Use --out with a new file in a writable directory.",
        ),
      ),
    );
  yield* Console.log(`Saved artifact ${outputPath} (${artifact.digest})`);
});

const BuildTarget = Schema.Literals(["convex", "bundle"]);
interface BuildOptions {
  readonly target: typeof BuildTarget.Type;
  readonly watch: boolean;
  readonly out: Option.Option<typeof ArtifactOutputPath.Type>;
}

const build = ({ target, watch: followEdits, out }: BuildOptions) =>
  Match.value(target).pipe(
    Match.when("convex", () =>
      Option.isSome(out)
        ? Effect.fail(userError("--out requires a bundle build."))
        : generateConvex(followEdits),
    ),
    Match.when("bundle", () =>
      followEdits
        ? Effect.fail(userError("--watch requires --target convex."))
        : out.pipe(
            Option.getOrElse(() => ArtifactOutputPath.make("deployment.json")),
            saveArtifact,
          ),
    ),
    Match.exhaustive,
  );

const readArtifact = Effect.fn("Command.readArtifact")(function* (
  artifactPath: typeof ArtifactInputPath.Type,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const bytes = yield* fileSystem
    .readFile(artifactPath)
    .pipe(
      Effect.mapError(() =>
        userError(
          "Cannot read --artifact. Supply a readable deployment artifact.",
        ),
      ),
    );
  const { Artifact } = yield* Effect.promise(() => import("@confect/bundle"));
  return yield* Artifact.decode(bytes).pipe(Effect.mapError(reportFailure));
});

interface DeployOptions {
  readonly url: Option.Option<typeof DeploymentUrl.Type>;
  readonly artifact: Option.Option<typeof ArtifactInputPath.Type>;
}

const deploymentTarget = Effect.fn("Command.deploymentTarget")(function* (
  prefix: "CONFECT_DEPLOY" | "CONFECT_DEV",
  assertedUrl: Option.Option<typeof DeploymentUrl.Type>,
) {
  const url = yield* Config.schema(DeploymentUrl, `${prefix}_URL`).pipe(
    Effect.mapError(() =>
      userError(
        `Set ${prefix}_URL alongside ${prefix}_KEY to pin the intended deployment.`,
      ),
    ),
  );
  if (Option.isSome(assertedUrl) && assertedUrl.value !== url) {
    return yield* userError(
      `Refusing deployment: --url must match ${prefix}_URL exactly.`,
    );
  }
  const adminKey = yield* Config.Redacted(`${prefix}_KEY`).pipe(
    Effect.mapError(() =>
      userError(
        `Set ${prefix}_KEY to the deploy or admin key for this deployment.`,
      ),
    ),
  );
  return { url, adminKey } satisfies typeof Deployment.Target.Service;
});

const deploy = Effect.fn("Command.deploy")(function* ({
  url,
  artifact,
}: DeployOptions) {
  const target = yield* deploymentTarget("CONFECT_DEPLOY", url);
  const { Deployment } = yield* Effect.promise(() => import("@confect/deploy"));
  const commit = yield* Match.valueTags(artifact, {
    Some: ({ value }) =>
      Deployment.validateTarget.pipe(
        Effect.mapError(reportFailure),
        Effect.andThen(readArtifact(value)),
        Effect.flatMap((checkedArtifact) =>
          Deployment.push(checkedArtifact).pipe(Effect.mapError(reportFailure)),
        ),
      ),
    None: () =>
      reportRuntime.pipe(
        Effect.andThen(Deployment.buildAndPush(".")),
        Effect.mapError(reportFailure),
      ),
  }).pipe(Effect.provideService(Deployment.Target, target));
  yield* reportCommit(commit);
});

const watchDirect = Effect.fn("Command.watchDirect")(function* (
  assertedUrl: Option.Option<typeof DeploymentUrl.Type>,
) {
  const target = yield* deploymentTarget("CONFECT_DEV", assertedUrl);
  const { Deployment } = yield* Effect.promise(() => import("@confect/deploy"));
  yield* Deployment.watch(".", (origin) =>
    reportRuntime.pipe(
      Effect.andThen(Console.info(`Development deployment: ${origin}`)),
    ),
  ).pipe(
    Stream.runForEach((result) =>
      Match.valueTags(result, {
        Failure: ({ failure }) =>
          failure.pipe(directWatchDiagnostic, Console.error),
        Success: ({ success }) => reportCommit(success),
      }),
    ),
    Effect.provideService(Deployment.Target, target),
    Effect.mapError((failure) =>
      Deployment.InvalidTargetError.is(failure) && failure.field === "adminKey"
        ? userError(
            "InvalidTargetError: Set CONFECT_DEV_KEY to a valid development deploy or admin key.",
          )
        : reportFailure(failure),
    ),
  );
});

const examples = Command.withExamples([
  {
    command: "pnpm exec confect dev",
    description: "Watch and push to your development backend with Node.js",
  },
  {
    command: "bunx --bun --no-install confect dev",
    description: "Watch and push to your development backend with Bun",
  },
  {
    command: "pnpm exec confect dev --target convex",
    description: "Watch and write Convex files without deploying",
  },
]);

const confect = Command.make("confect").pipe(
  Command.withDescription(
    "Generate local files, build a deployment artifact or deploy to an existing target. The build runtime does not change the runtime of your Convex functions.",
  ),
  Command.withSubcommands([
    Command.make(
      "build",
      {
        target: Flag.Literals("target", BuildTarget.literals).pipe(
          Flag.withDefault("bundle"),
          Flag.withDescription(
            "Build an offline bundle (default) or write Convex files.",
          ),
        ),
        out: Flag.String("out").pipe(
          Flag.map((value) => ArtifactOutputPath.make(value)),
          Flag.withDescription(
            "New artifact file (default: deployment.json). Avoid shared or public folders. On Windows, choose a private directory first; files inherit its permissions.",
          ),
          Flag.optional,
        ),
        watch: Flag.Boolean("watch").pipe(
          Flag.withDefault(false),
          Flag.withDescription(
            "Regenerate on source edits (--target convex only)",
          ),
        ),
      },
      build,
    ).pipe(
      Command.withDescription(
        "Build an offline artifact or write helpers and wrappers with --target convex. Only you and your deployment job should be able to read the bundle's server code and source maps.",
      ),
    ),
    Command.make("codegen", {}, generateHelpers).pipe(
      Command.withDescription(
        "Write Confect helpers and types once without Convex wrappers or deployment.",
      ),
    ),
    Command.make(
      "deploy",
      {
        url: Flag.String("url").pipe(
          Flag.map((value) => DeploymentUrl.make(value)),
          Flag.withDescription(
            "Optional check: must match CONFECT_DEPLOY_URL exactly; never overrides it.",
          ),
          Flag.optional,
        ),
        artifact: Flag.String("artifact").pipe(
          Flag.map((value) => ArtifactInputPath.make(value)),
          Flag.withDescription(
            "Trusted saved artifact instead of building from source",
          ),
          Flag.optional,
        ),
      },
      deploy,
    ).pipe(
      Command.withDescription(
        "Upload code and maps and replace the deployed app. Requires CONFECT_DEPLOY_URL and CONFECT_DEPLOY_KEY in the environment.",
      ),
    ),
    Command.make(
      "dev",
      {
        target: Flag.Literals("target", ["direct", "convex"]).pipe(
          Flag.withDefault("direct"),
          Flag.withDescription(
            "Push directly (default) or generate files without deploying (--target convex).",
          ),
        ),
        url: Flag.String("url").pipe(
          Flag.map((value) => DeploymentUrl.make(value)),
          Flag.withDescription(
            "Optional check for direct development: must match CONFECT_DEV_URL exactly; never overrides it.",
          ),
          Flag.optional,
        ),
      },
      ({ target, url }) =>
        Match.value(target).pipe(
          Match.when("direct", () => watchDirect(url)),
          Match.when("convex", () =>
            Option.isSome(url)
              ? Effect.fail(userError("--url requires direct development."))
              : generateConvex(true),
          ),
          Match.exhaustive,
        ),
    ).pipe(
      Command.withDescription(
        "Write Confect helpers and upload code and maps on startup and edits. Set CONFECT_DEV_URL and CONFECT_DEV_KEY for a development backend only. Stop convex dev first. Use --target convex to generate only (build --target convex --watch).",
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
