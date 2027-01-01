import * as NodeUrl from "node:url";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Source from "../Source.ts";

const Application = Schema.Struct({
  _isRoot: Schema.Literal(true),
  use: Schema.declare(Predicate.isFunction),
  export: Schema.declare(Predicate.isFunction),
  _childComponents: Schema.Array(
    Schema.TupleWithRest(
      Schema.Tuple([
        Source.MountName,
        Schema.Struct({
          componentDefinitionPath: Source.FileSystemPath,
          defaultName: Source.MountName.check(Schema.isNonEmpty()),
        }),
      ]),
      [Schema.Unknown],
    ),
  ),
});

const Component = Schema.Struct({
  ...Application.fields,
  _isRoot: Schema.Literal(false),
  _name: Source.MountName.check(Schema.isNonEmpty()),
});

const Mounts = Schema.Array(
  Schema.Struct({
    name: Source.MountName.check(
      Schema.isPattern(/^(?!_+$)[A-Za-z_][A-Za-z0-9_]{0,63}$/u),
    ),
    componentDefinitionPath: Source.FileSystemPath.check(Schema.isNonEmpty()),
  }),
).check(
  Schema.makeFilter(
    (mounts) =>
      Array.dedupe(Array.map(mounts, ({ name }) => name)).length ===
        mounts.length || "Duplicate component mount name",
  ),
);

const ApplicationDefinitionErrorTypeId =
  "~@confect/compiler/ConfectApp/ApplicationDefinitionError";
/**
 * The Convex configuration failed to load or did not export a root app with
 * valid direct component mounts.
 *
 * @category Errors
 */
export class ApplicationDefinitionError extends Schema.TaggedError<ApplicationDefinitionError>()(
  "ApplicationDefinitionError",
  {
    applicationDefinitionSource: Source.ApplicationDefinition,
    cause: Schema.String,
  },
) {
  readonly [ApplicationDefinitionErrorTypeId] =
    ApplicationDefinitionErrorTypeId;
  static is(value: unknown): value is ApplicationDefinitionError {
    return Predicate.hasProperty(value, ApplicationDefinitionErrorTypeId);
  }
  override get message() {
    return `${this.applicationDefinitionSource.absoluteFilePath}: ${this.cause}`;
  }
}

/**
 * @internal
 */
export const Request = Schema.TaggedStruct("Application", {
  applicationDefinitionSource: Source.ApplicationDefinition,
  childDefinitionPaths: Schema.Array(Source.FileSystemPath),
});

const Response = Schema.Union([
  Schema.TaggedStruct("Mounts", {
    applicationDefinitionSource: Source.ApplicationDefinition,
    mounts: Mounts,
    children: Schema.Array(
      Schema.Struct({
        absoluteFilePath: Source.FileSystemPath,
        mounts: Mounts,
      }),
    ),
  }),
  ApplicationDefinitionError,
]);

/**
 * @internal
 */
export const run = Effect.fn("ComponentMounts.run")(function* ({
  applicationDefinitionSource,
  childDefinitionPaths,
}: typeof Request.Type) {
  const loadMounts = (
    absoluteFilePath: string,
    schema: typeof Application | typeof Component,
  ) =>
    Effect.tryPromise({
      try: (): Promise<object> =>
        import(NodeUrl.pathToFileURL(absoluteFilePath).href),
      catch: (cause) =>
        ApplicationDefinitionError.make({
          applicationDefinitionSource,
          cause: String(cause),
        }),
    }).pipe(
      Effect.flatMap(
        Schema.decodeUnknownEffect(Schema.Struct({ default: schema })),
      ),
      Effect.flatMap(({ default: definition }) =>
        Schema.decodeEffect(Mounts)(
          Array.map(
            definition._childComponents,
            ([name, { componentDefinitionPath }]) => ({
              name,
              componentDefinitionPath,
            }),
          ),
        ),
      ),
      Effect.mapError((error) =>
        ApplicationDefinitionError.is(error)
          ? error
          : ApplicationDefinitionError.make({
              applicationDefinitionSource,
              cause:
                absoluteFilePath ===
                applicationDefinitionSource.absoluteFilePath
                  ? error.message
                  : `${absoluteFilePath}: ${error.message}`,
            }),
      ),
    );
  const mountsResult = yield* Effect.gen(function* () {
    const mounts = yield* loadMounts(
      applicationDefinitionSource.absoluteFilePath,
      Application,
    );
    const children = yield* Effect.forEach(
      childDefinitionPaths,
      (absoluteFilePath) =>
        Effect.map(loadMounts(absoluteFilePath, Component), (childMounts) => ({
          absoluteFilePath,
          mounts: childMounts,
        })),
      { concurrency: 1 },
    );
    return { mounts, children };
  }).pipe(Effect.result);
  const response = Match.valueTags(mountsResult, {
    Success: ({ success }) => ({
      _tag: "Mounts" as const,
      applicationDefinitionSource,
      ...success,
    }),
    Failure: ({ failure }) => failure,
  });
  return yield* Schema.encodeEffect(Response)(response);
});

/**
 * @internal
 */
export const fromWorkerMessage = Effect.fn("ComponentMounts.fromWorkerMessage")(
  function* (
    { applicationDefinitionSource, childDefinitionPaths }: typeof Request.Type,
    definitionPaths: ReadonlyArray<string>,
    message: unknown,
  ) {
    const validMounts = (mounts: typeof Mounts.Type) =>
      Array.every(mounts, ({ componentDefinitionPath }) =>
        Array.contains(definitionPaths, componentDefinitionPath),
      );
    const decoded = yield* Schema.decodeUnknownEffect(
      Response.check(
        Schema.makeFilter(
          (response) =>
            (response.applicationDefinitionSource.absoluteFilePath ===
              applicationDefinitionSource.absoluteFilePath &&
              response.applicationDefinitionSource.logicalModulePath ===
                applicationDefinitionSource.logicalModulePath &&
              (response._tag !== "Mounts" ||
                (validMounts(response.mounts) &&
                  response.children.length === childDefinitionPaths.length &&
                  Array.every(
                    response.children,
                    ({ absoluteFilePath, mounts }, index) =>
                      childDefinitionPaths[index] === absoluteFilePath &&
                      validMounts(mounts),
                  )))) ||
            "Unexpected component origin",
        ),
      ),
    )(message, { onExcessProperty: "error" }).pipe(
      Effect.mapError((cause) =>
        ApplicationDefinitionError.make({
          applicationDefinitionSource,
          cause: cause.message,
        }),
      ),
    );
    return yield* Match.valueTags(decoded, {
      Mounts: ({ mounts, children }) => Effect.succeed({ mounts, children }),
      ApplicationDefinitionError: (error) => Effect.fail(error),
    });
  },
);
