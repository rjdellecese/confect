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
        Schema.String,
        Schema.Struct({
          componentDefinitionPath: Schema.String,
          defaultName: Schema.NonEmptyString,
        }),
      ]),
      [Schema.Unknown],
    ),
  ),
});

const Mounts = Schema.Array(
  Schema.Struct({
    name: Schema.String.check(
      Schema.isPattern(/^(?!_+$)[A-Za-z_][A-Za-z0-9_]{0,63}$/u),
    ),
    componentDefinitionPath: Schema.NonEmptyString,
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
});

const Response = Schema.Union([
  Schema.TaggedStruct("Mounts", {
    applicationDefinitionSource: Source.ApplicationDefinition,
    mounts: Mounts,
  }),
  ApplicationDefinitionError,
]);

/**
 * @internal
 */
export const run = Effect.fn("ComponentMounts.run")(function* ({
  applicationDefinitionSource,
}: typeof Request.Type) {
  const mountsResult = yield* Effect.tryPromise({
    try: (): Promise<object> =>
      import(
        NodeUrl.pathToFileURL(applicationDefinitionSource.absoluteFilePath).href
      ),
    catch: (cause) =>
      ApplicationDefinitionError.make({
        applicationDefinitionSource,
        cause: String(cause),
      }),
  }).pipe(
    Effect.flatMap(
      Schema.decodeUnknownEffect(Schema.Struct({ default: Application })),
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
    Effect.result,
  );
  const response = Match.valueTags(mountsResult, {
    Success: ({ success: mounts }) => ({
      _tag: "Mounts" as const,
      applicationDefinitionSource,
      mounts,
    }),
    Failure: ({ failure }) =>
      Match.value(failure).pipe(
        Match.when(
          (error) => ApplicationDefinitionError.is(error),
          (error) => error,
        ),
        Match.when(Schema.isSchemaError, (error) =>
          ApplicationDefinitionError.make({
            applicationDefinitionSource,
            cause: error.message,
          }),
        ),
        Match.exhaustive,
      ),
  });
  return yield* Schema.encodeEffect(Response)(response);
});

/**
 * @internal
 */
export const fromWorkerMessage = Effect.fn("ComponentMounts.fromWorkerMessage")(
  function* (
    applicationDefinitionSource: typeof Source.ApplicationDefinition.Type,
    definitionPaths: ReadonlyArray<string>,
    message: unknown,
  ) {
    const decoded = yield* Schema.decodeUnknownEffect(
      Response.check(
        Schema.makeFilter(
          (response) =>
            (response.applicationDefinitionSource.absoluteFilePath ===
              applicationDefinitionSource.absoluteFilePath &&
              response.applicationDefinitionSource.logicalModulePath ===
                applicationDefinitionSource.logicalModulePath &&
              (response._tag !== "Mounts" ||
                Array.every(response.mounts, ({ componentDefinitionPath }) =>
                  Array.contains(definitionPaths, componentDefinitionPath),
                ))) ||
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
      Mounts: ({ mounts }) => Effect.succeed(mounts),
      ApplicationDefinitionError: (error) => Effect.fail(error),
    });
  },
);
