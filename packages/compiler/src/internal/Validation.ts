import * as NodeUrl from "node:url";
import type * as GroupSpec from "@confect/core/GroupSpec";
import type * as RegistryItems from "@confect/server/RegistryItems";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Source from "../Source.ts";
import * as Overlay from "./Overlay.ts";

const RefsLoadErrorTypeId = "~@confect/compiler/ConfectApp/RefsLoadError";
/**
 * The assembled Spec could not produce a refs tree, for example because a
 * function and a nested group occupy the same path.
 *
 * @category Errors
 */
export class RefsLoadError extends Schema.TaggedError<RefsLoadError>()(
  "RefsLoadError",
  {
    refsFilePath: Source.FileSystemPath,
    cause: Schema.String,
  },
) {
  readonly [RefsLoadErrorTypeId] = RefsLoadErrorTypeId;
  static is(value: unknown): value is RefsLoadError {
    return Predicate.hasProperty(value, RefsLoadErrorTypeId);
  }
  override get message() {
    return `${this.refsFilePath}: ${this.cause}`;
  }
}

const InvalidMiddlewareErrorTypeId =
  "~@confect/compiler/ConfectApp/InvalidMiddlewareError";
/**
 * A group or function has incompatible middleware attachments.
 *
 * @category Errors
 */
export class InvalidMiddlewareError extends Schema.TaggedError<InvalidMiddlewareError>()(
  "InvalidMiddlewareError",
  {
    groupSpec: Source.Spec,
    middlewareKey: Source.MiddlewareKey,
    cause: Schema.String,
  },
) {
  readonly [InvalidMiddlewareErrorTypeId] = InvalidMiddlewareErrorTypeId;
  static is(value: unknown): value is InvalidMiddlewareError {
    return Predicate.hasProperty(value, InvalidMiddlewareErrorTypeId);
  }
  override get message() {
    return `${this.groupSpec.absoluteFilePath}: ${this.cause}`;
  }
}

const ImplLoadErrorTypeId = "~@confect/compiler/ConfectApp/ImplLoadError";
/**
 * Importing an Impl or building its layer failed.
 *
 * @category Errors
 */
export class ImplLoadError extends Schema.TaggedError<ImplLoadError>()(
  "ImplLoadError",
  {
    groupImpl: Source.Impl,
    cause: Schema.String,
  },
) {
  readonly [ImplLoadErrorTypeId] = ImplLoadErrorTypeId;
  static is(value: unknown): value is ImplLoadError {
    return Predicate.hasProperty(value, ImplLoadErrorTypeId);
  }
  override get message() {
    return `${this.groupImpl.absoluteFilePath}: ${this.cause}`;
  }
}

const InvalidImplErrorTypeId = "~@confect/compiler/ConfectApp/InvalidImplError";
/**
 * An Impl did not default-export a finalized layer for its sibling Spec.
 *
 * @category Errors
 */
export class InvalidImplError extends Schema.TaggedError<InvalidImplError>()(
  "InvalidImplError",
  {
    groupImpl: Source.Impl,
  },
) {
  readonly [InvalidImplErrorTypeId] = InvalidImplErrorTypeId;
  static is(value: unknown): value is InvalidImplError {
    return Predicate.hasProperty(value, InvalidImplErrorTypeId);
  }
  override get message() {
    return `${this.groupImpl.absoluteFilePath}: Expected a finalized GroupImpl layer for ${Source.siblingFilePath(this.groupImpl)}`;
  }
}

const AsyncRegistrationErrorTypeId =
  "~@confect/compiler/ConfectApp/AsyncRegistrationError";
/**
 * Building a registration layer suspended. The Convex module must register
 * functions synchronously, even when handlers need asynchronous dependencies.
 *
 * @category Errors
 */
export class AsyncRegistrationError extends Schema.TaggedError<AsyncRegistrationError>()(
  "AsyncRegistrationError",
  { groupImpl: Source.Impl },
) {
  readonly [AsyncRegistrationErrorTypeId] = AsyncRegistrationErrorTypeId;
  static is(value: unknown): value is AsyncRegistrationError {
    return Predicate.hasProperty(value, AsyncRegistrationErrorTypeId);
  }
  override get message() {
    return `${this.groupImpl.absoluteFilePath}: Group registration must be synchronous. Move asynchronous work into a handler or an invocation-time dependency.`;
  }
}

const RegistrationErrorTypeId =
  "~@confect/compiler/ConfectApp/RegistrationError";
/**
 * Function or middleware registrations do not match the sibling Spec.
 *
 * @category Errors
 */
export class RegistrationError extends Schema.TaggedError<RegistrationError>()(
  "RegistrationError",
  {
    groupImpl: Source.Impl,
    missingFunctionNames: Schema.Array(Source.FunctionName),
    extraFunctionNames: Schema.Array(Source.FunctionName),
    missingMiddlewareKeys: Schema.Array(Source.MiddlewareKey),
    extraMiddlewareKeys: Schema.Array(Source.MiddlewareKey),
  },
) {
  readonly [RegistrationErrorTypeId] = RegistrationErrorTypeId;
  static is(value: unknown): value is RegistrationError {
    return Predicate.hasProperty(value, RegistrationErrorTypeId);
  }
  override get message() {
    return `${this.groupImpl.absoluteFilePath}: Missing functions [${Array.join(this.missingFunctionNames, ", ")}], extra functions [${Array.join(this.extraFunctionNames, ", ")}], missing middleware [${Array.join(this.missingMiddlewareKeys, ", ")}], extra middleware [${Array.join(this.extraMiddlewareKeys, ", ")}]`;
  }
}

/**
 * @internal
 */
export const Failure = Schema.Union([
  RefsLoadError,
  InvalidMiddlewareError,
  ImplLoadError,
  InvalidImplError,
  AsyncRegistrationError,
  RegistrationError,
]);

/**
 * @internal
 */
export const loadRefs = (refsFilePath: Source.FileSystemPath) =>
  Effect.tryPromise({
    try: (): Promise<object> => import(Overlay.specifier(refsFilePath)),
    catch: (cause) =>
      RefsLoadError.make({ refsFilePath, cause: globalThis.String(cause) }),
  });

const importModule = (absoluteFilePath: string) =>
  Effect.tryPromise({
    try: (): Promise<object> =>
      import(NodeUrl.pathToFileURL(absoluteFilePath).href),
    catch: (cause) => new Cause.UnknownError(cause),
  });

const checkRegistrations = (
  groupImpl: typeof Source.Impl.Type,
  spec: GroupSpec.AnyWithProps,
  registeredFunctionNames: ReadonlyArray<Source.FunctionName>,
  registeredMiddlewareKeys: ReadonlyArray<Source.MiddlewareKey>,
) => {
  const expectedFunctionNames = Array.map(Record.keys(spec.functions), (name) =>
    Source.FunctionName.make(name),
  );
  const expectedMiddlewareKeys = Array.dedupe(
    Array.map(
      [
        ...spec.middlewareSpecs,
        ...Array.flatMap(
          Record.values(spec.functions),
          (functionSpec) => functionSpec.middlewareSpecs,
        ),
      ],
      ({ key }) => Source.MiddlewareKey.make(key),
    ),
  );
  const differences = {
    missingFunctionNames: Array.difference(
      expectedFunctionNames,
      registeredFunctionNames,
    ),
    extraFunctionNames: Array.difference(
      registeredFunctionNames,
      expectedFunctionNames,
    ),
    missingMiddlewareKeys: Array.difference(
      expectedMiddlewareKeys,
      registeredMiddlewareKeys,
    ),
    extraMiddlewareKeys: Array.difference(
      registeredMiddlewareKeys,
      expectedMiddlewareKeys,
    ),
  };
  return Array.every(Record.values(differences), (names) => names.length === 0)
    ? Effect.void
    : Effect.fail(RegistrationError.make({ groupImpl, ...differences }));
};

const failRegistration = (
  groupImpl: typeof Source.Impl.Type,
  cause: Cause.Cause<unknown>,
) =>
  cause.pipe(
    Cause.findErrorOption,
    Match.value,
    Match.when(
      { _tag: "Some", value: (error: unknown) => InvalidImplError.is(error) },
      ({ value }) => Effect.fail(value),
    ),
    Match.orElse(() => {
      const suspendedFiber = Array.findFirst(cause.reasons, (reason) =>
        Cause.isDieReason(reason) && Cause.isAsyncFiberError(reason.defect)
          ? Option.some(reason.defect.fiber)
          : Option.none(),
      );
      return Match.valueTags(suspendedFiber, {
        Some: ({ value: fiber }) =>
          Effect.gen(function* () {
            yield* Effect.forkDetach(Fiber.interrupt(fiber), {
              startImmediately: true,
            });
            return yield* AsyncRegistrationError.make({ groupImpl });
          }),
        None: () =>
          Effect.fail(
            ImplLoadError.make({ groupImpl, cause: Cause.pretty(cause) }),
          ),
      });
    }),
  );

/**
 * @internal
 */
export const RefsScope = Schema.Literals(["Application", "Group", "Unchanged"]);

/**
 * @internal
 */
export const validateGroup = Effect.fn("Validation.validateGroup")(function* (
  {
    groupName,
    groupImpl,
    groupSpec,
  }: {
    readonly groupName: Source.GroupName;
    readonly groupImpl: typeof Source.Impl.Type;
    readonly groupSpec: typeof Source.Spec.Type;
  },
  {
    refsScope,
    refsFilePath,
  }: {
    readonly refsScope: typeof RefsScope.Type;
    readonly refsFilePath: Source.FileSystemPath;
  },
) {
  const [GroupImpl, Registry, GroupSpec, MiddlewareAttachment] =
    yield* Effect.promise(() =>
      Promise.all([
        import("@confect/server/GroupImpl"),
        import("@confect/server/Registry"),
        import("@confect/core/GroupSpec"),
        import("@confect/core/MiddlewareAttachment"),
      ]),
    );
  const loadError = (error: Cause.UnknownError) =>
    ImplLoadError.make({ groupImpl, cause: globalThis.String(error.cause) });
  const specModule = yield* importModule(groupSpec.absoluteFilePath).pipe(
    Effect.mapError(loadError),
  );
  if (
    !Predicate.hasProperty(specModule, "default") ||
    !GroupSpec.isGroupSpec(specModule.default)
  ) {
    return yield* InvalidImplError.make({ groupImpl });
  }
  const spec = specModule.default;
  const loadGroupRefs = Effect.fnUntraced(function* () {
    const [Refs, Spec] = yield* Effect.promise(() =>
      Promise.all([import("@confect/core/Refs"), import("@confect/core/Spec")]),
    );
    yield* Effect.try({
      try: () => Refs.make(Spec.fromGroups({ [groupName]: spec })),
      catch: (cause) =>
        RefsLoadError.make({
          refsFilePath,
          cause: globalThis.String(cause),
        }),
    });
  });
  yield* Match.value(refsScope).pipe(
    Match.when("Group", loadGroupRefs),
    Match.whenOr("Application", "Unchanged", () => Effect.void),
    Match.exhaustive,
  );
  yield* Effect.fromResult(GroupSpec.validateMiddleware(spec)).pipe(
    Effect.mapError((failure) =>
      InvalidMiddlewareError.make({
        groupSpec,
        middlewareKey: Source.MiddlewareKey.make(failure.middlewareKey),
        cause: MiddlewareAttachment.formatValidationError(failure),
      }),
    ),
  );
  const implModule = yield* importModule(groupImpl.absoluteFilePath).pipe(
    Effect.mapError(loadError),
  );
  if (!Predicate.hasProperty(implModule, "default")) {
    return yield* InvalidImplError.make({ groupImpl });
  }
  const registry = yield* Ref.make<RegistryItems.RegistryItems>({});
  const validationContext = Context.make<unknown, typeof registry>(
    Registry.Registry,
    registry,
  );
  const registrationExit = Effect.succeed(implModule.default).pipe(
    Effect.filterOrFail(Layer.isLayer, () =>
      InvalidImplError.make({ groupImpl }),
    ),
    Effect.flatMap(Layer.build),
    Effect.scoped,
    Effect.runSyncExitWith(validationContext),
  );
  const registrationContext = yield* Match.valueTags(registrationExit, {
    Failure: ({ cause }) => failRegistration(groupImpl, cause),
    Success: ({ value }) => Effect.succeed(value),
  });
  const finalized = Context.getOption(
    registrationContext,
    GroupImpl.GroupImpl({ finalizationStatus: "Finalized" }),
  );
  if (
    Option.isNone(finalized) ||
    !GroupImpl.isFinalizedGroupImpl(finalized.value) ||
    finalized.value.spec !== spec
  ) {
    return yield* InvalidImplError.make({ groupImpl });
  }
  yield* checkRegistrations(
    groupImpl,
    spec,
    Array.map(finalized.value.registeredFunctionNames, (name) =>
      Source.FunctionName.make(name),
    ),
    Array.map(finalized.value.registeredMiddlewareKeys, (key) =>
      Source.MiddlewareKey.make(key),
    ),
  );
});
