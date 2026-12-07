import * as Array from "effect/Array";
import * as Chunk from "effect/Chunk";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HashSet from "effect/HashSet";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { ImplModulePath } from "./ImplModulePath";
import * as SpecModulePath from "./SpecModulePath";
import { TableModulePath } from "./TableModulePath";
import { ConfectDirectory } from "./ConfectDirectory";
import { ConvexDirectory } from "./ConvexDirectory";
import { CONVEX_CONFIG_FILENAME } from "./ConvexConfig";
import { discoverLeafImplFiles, discoverLeafSpecFiles } from "./LeafModule";
import * as RootDependencies from "./RootDependencies";
import { discoverTableFiles } from "./TableModule";
import type { TableModule } from "./TableModule";

export type Kind = Data.TaggedEnum<{
  Spec: { readonly relativePath: SpecModulePath.SpecModulePath };
  Impl: { readonly relativePath: ImplModulePath };
  Table: { readonly relativePath: TableModulePath };
  Http: { readonly relativePath: "http.ts" };
  Crons: { readonly relativePath: "crons.ts" };
  Auth: { readonly relativePath: "auth.ts" };
  RootDependencies: {
    readonly relativePath: (typeof RootDependencies.FILENAMES)[RootDependencies.Kind];
  };
  Config: object;
}>;

export const Kind = Data.taggedEnum<Kind>();
export const Declaration = Schema.TaggedUnion({
  Spec: { relativePath: SpecModulePath.SpecModulePath },
  Table: { relativePath: TableModulePath },
});
export type Declaration = typeof Declaration.Type;

interface DeclarationPlan {
  readonly tables: ReadonlyArray<TableModule>;
  readonly paths: ReadonlyArray<ImplModulePath>;
}

/**
 * @internal
 */
export const planDeclarations = (
  declarations: Array.NonEmptyReadonlyArray<Declaration>,
  affectedImpls: ReadonlyArray<ImplModulePath>,
  path: Path.Path,
): DeclarationPlan => {
  const plan = Array.reduce(
    declarations,
    {
      tables: Chunk.empty<TableModule>(),
      paths: HashSet.fromIterable(affectedImpls),
    },
    (state, declaration) =>
      Declaration.match(declaration, {
        Spec: ({ relativePath }) => ({
          ...state,
          paths: HashSet.add(state.paths, SpecModulePath.toImpl(relativePath)),
        }),
        Table: ({ relativePath }) => ({
          ...state,
          tables: Chunk.append(state.tables, {
            relativePath,
            tableName: path.parse(relativePath).name,
          }),
        }),
      }),
  );
  return {
    tables: Chunk.toReadonlyArray(plan.tables),
    paths: Array.fromIterable(plan.paths),
  };
};

export type EntryPoint = Kind & {
  readonly absolutePath: string;
  readonly inputPath: string;
};
export type OptionalFile = "Http" | "Crons" | "Auth";

export const isOptional = Predicate.or(
  Kind.$is("Http"),
  Predicate.or(Kind.$is("Crons"), Kind.$is("Auth")),
);

export const parse = (
  relativePath: string,
): Option.Option<Exclude<Kind, { readonly _tag: "Config" }>> => {
  if (relativePath === "http.ts") {
    return Option.some(Kind.Http({ relativePath }));
  }
  if (relativePath === "crons.ts") {
    return Option.some(Kind.Crons({ relativePath }));
  }
  if (relativePath === "auth.ts") {
    return Option.some(Kind.Auth({ relativePath }));
  }
  const rootDependenciesFilename = Array.findFirst(
    Record.values(RootDependencies.FILENAMES),
    (filename) => filename === relativePath,
  );
  if (Option.isSome(rootDependenciesFilename)) {
    return Option.some(
      Kind.RootDependencies({ relativePath: rootDependenciesFilename.value }),
    );
  }
  const tablePath = Schema.decodeOption(TableModulePath)(relativePath);
  if (Option.isSome(tablePath)) {
    return Option.some(Kind.Table({ relativePath: tablePath.value }));
  }
  const specPath = Schema.decodeOption(SpecModulePath.SpecModulePath)(
    relativePath,
  );
  if (Option.isSome(specPath)) {
    return Option.some(Kind.Spec({ relativePath: specPath.value }));
  }
  return Schema.decodeOption(ImplModulePath)(relativePath).pipe(
    Option.map((implPath) => Kind.Impl({ relativePath: implPath })),
  );
};

/**
 * Lists the entry points under `confect/` and `convex/`. Discovery restarts
 * every 10 milliseconds, for about a second, while a scan finds a path gone or,
 * as Windows reports a directory still pending deletion, refused.
 *
 * @internal
 */
export const discover = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const confectDirectory = yield* ConfectDirectory.get;

  const tryEntry = Effect.fnUntraced(function* (
    kind: Exclude<Kind, { readonly _tag: "Config" }>,
  ) {
    const absolutePath = path.join(confectDirectory, kind.relativePath);
    if (!(yield* fs.exists(absolutePath))) {
      return Option.none<EntryPoint>();
    }
    return Option.some<EntryPoint>({
      ...kind,
      absolutePath,
      inputPath: yield* fs
        .realPath(absolutePath)
        .pipe(Effect.orElseSucceed(() => absolutePath)),
    });
  });

  const fixedEntryOptions = yield* Effect.all(
    [
      tryEntry(Kind.Http({ relativePath: "http.ts" })),
      tryEntry(Kind.Crons({ relativePath: "crons.ts" })),
      tryEntry(Kind.Auth({ relativePath: "auth.ts" })),
      ...Array.map(Record.values(RootDependencies.FILENAMES), (relativePath) =>
        tryEntry(Kind.RootDependencies({ relativePath })),
      ),
    ],
    { concurrency: 1 },
  );

  const moduleRelativePaths = yield* Effect.all(
    [discoverLeafSpecFiles, discoverLeafImplFiles, discoverTableFiles],
    { concurrency: 1 },
  ).pipe(Effect.map(Array.flatten));
  const moduleEntryOptions = yield* Effect.forEach(
    Array.getSomes(Array.map(moduleRelativePaths, parse)),
    tryEntry,
    { concurrency: 1 },
  );

  // `convex/convex.config.ts` feeds the generated components registry, so
  // edits to it (or to a locally-defined component definition it imports—npm component definitions are externalized and not watched) must re-run
  // codegen.
  const convexDirectory = yield* ConvexDirectory.get;
  const absolutePath = path.join(convexDirectory, CONVEX_CONFIG_FILENAME);
  const convexConfigEntryOption = (yield* fs.exists(absolutePath))
    ? Option.some<EntryPoint>({
        ...Kind.Config(),
        absolutePath,
        inputPath: yield* fs
          .realPath(absolutePath)
          .pipe(Effect.orElseSucceed(() => absolutePath)),
      })
    : Option.none<EntryPoint>();

  return Array.getSomes([
    ...fixedEntryOptions,
    convexConfigEntryOption,
    ...moduleEntryOptions,
  ]);
}).pipe(
  Effect.retry({
    schedule: Schedule.spaced("10 millis"),
    times: 100,
    while: (error) =>
      error._tag === "PlatformError" &&
      (error.reason._tag === "NotFound" ||
        error.reason._tag === "PermissionDenied"),
  }),
);
