import { Unowned } from "alchemy/AdoptPolicy";
import { isResolved } from "alchemy/Diff";
import type { PropsInput } from "alchemy/Input";
import * as Output from "alchemy/Output";
import * as Provider from "alchemy/Provider";
import type { ProviderServiceInput } from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Array from "effect/Array";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Effectable from "effect/Effectable";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Rec from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { AdoptionRequired } from "./Errors.js";
import type { Providers } from "./internal/Collection.js";
import * as Journal from "./internal/Journal.js";
import * as Platform from "./internal/Platform.js";
import { authorize } from "./internal/Target.js";

type Secret = Redacted.Redacted<string>;
type Values = Readonly<Record<string, Secret>>;

/**
 * Desired state of a `Convex.BorrowedEnvironmentVariables` map.
 *
 * @category Models
 */
export interface BorrowedEnvironmentVariablesProps {
  /**
   * The target deployment's name and Convex cloud URL. Pass a
   * `Convex.Deployment` or an object with both fields. Changing the URL fails
   * with `EnvironmentTargetChange`.
   *
   * @category Models
   */
  readonly deployment: { readonly name: string; readonly url: string };
  /**
   * A deploy key that permits both `deployment:env:view` and
   * `deployment:env:write`.
   *
   * @category Models
   */
  readonly deployKey: Redacted.Redacted<string>;
  /**
   * The values to apply, by variable name. The names must be literal keys known
   * when the resource is declared; a value may be `Redacted`.
   *
   * @category Models
   */
  readonly variables: Readonly<
    Record<string, string | Redacted.Redacted<string>>
  >;
}

/**
 * What a `Convex.BorrowedEnvironmentVariables` resource keeps so that it can
 * restore the values it borrowed.
 *
 * - `Adopting`: adoption found these `originals`, and nothing is written yet.
 * - `Managing`: the resource wrote `applied` and restores `originals` with
 *   `deployKey` when it releases a name.
 * - `Released`: the resource manages no name.
 *
 * @internal
 */
export type Borrow = Data.TaggedEnum<{
  Adopting: { readonly originals: Values };
  Managing: {
    readonly originals: Values;
    readonly applied: Values;
    readonly deployKey: Secret;
  };
  Released: Record<never, never>;
}>;

/**
 * Constructors and an exhaustive `$match` for {@link Borrow}.
 *
 * @internal
 */
export const Borrow = Data.taggedEnum<Borrow>();

/**
 * Observed state of a `Convex.BorrowedEnvironmentVariables` map.
 *
 * @category Models
 */
export interface BorrowedEnvironmentVariablesAttributes {
  /**
   * The deployment's Convex cloud URL. Pass it to a resource that must wait for
   * the values.
   *
   * @category Models
   */
  readonly url: string;
  /**
   * The variable names the resource currently borrows.
   *
   * @category Models
   */
  readonly names: ReadonlyArray<string>;
  /**
   * The original values and the deploy key that restore them. Alchemy persists
   * it in the stack's state.
   *
   * @internal
   */
  readonly borrow: Borrow;
}

/**
 * A map of borrowed environment variables on one deployment, with
 * {@link BorrowedEnvironmentVariablesProps} as its input and
 * {@link BorrowedEnvironmentVariablesAttributes} as its output.
 *
 * @category Resources
 */
export type BorrowedEnvironmentVariables = Resource<
  "Convex.BorrowedEnvironmentVariables",
  BorrowedEnvironmentVariablesProps,
  BorrowedEnvironmentVariablesAttributes,
  never,
  Providers
>;

const ConflictingEnvironmentNamesTypeId =
  "~@confect/alchemy/BorrowedEnvironmentVariables/ConflictingEnvironmentNames";

/**
 * A variable map that declares both `Type` and `FQN`. Alchemy would read such a
 * map as a reference to another resource, so declare the two names on separate
 * `Convex.BorrowedEnvironmentVariables` resources.
 *
 * @category Errors
 */
export class ConflictingEnvironmentNames extends Schema.TaggedError<ConflictingEnvironmentNames>()(
  "ConflictingEnvironmentNames",
  {
    names: Schema.Tuple([Schema.Literal("Type"), Schema.Literal("FQN")]),
  },
) {
  /**
   * Marks this value as a `ConflictingEnvironmentNames` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [ConflictingEnvironmentNamesTypeId] =
    ConflictingEnvironmentNamesTypeId;

  /**
   * Returns `true` when the value is a `ConflictingEnvironmentNames`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is ConflictingEnvironmentNames {
    return Predicate.hasProperty(u, ConflictingEnvironmentNamesTypeId);
  }

  override get message() {
    return `Declare Type and FQN on separate environment resources.`;
  }
}

const ReservedEnvironmentVariableNameTypeId =
  "~@confect/alchemy/BorrowedEnvironmentVariables/ReservedEnvironmentVariableName";

/**
 * A variable map that declares `__proto__`, `__redacted__`, `__date__`, or
 * `__bytes__`, which Alchemy cannot preserve as a key in its state. Manage that
 * name directly in Convex or with a `Convex.EnvironmentVariable`.
 *
 * @category Errors
 */
export class ReservedEnvironmentVariableName extends Schema.TaggedError<ReservedEnvironmentVariableName>()(
  "ReservedEnvironmentVariableName",
  {
    /**
     * The variable's name.
     *
     * @category Errors
     */
    variableName: Schema.String,
  },
) {
  /**
   * Marks this value as a `ReservedEnvironmentVariableName` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [ReservedEnvironmentVariableNameTypeId] =
    ReservedEnvironmentVariableNameTypeId;

  /**
   * Returns `true` when the value is a `ReservedEnvironmentVariableName`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is ReservedEnvironmentVariableName {
    return Predicate.hasProperty(u, ReservedEnvironmentVariableNameTypeId);
  }

  override get message() {
    return `Cannot borrow ${this.variableName}: Alchemy state cannot store that name.`;
  }
}

const UnresolvedEnvironmentVariableNamesTypeId =
  "~@confect/alchemy/BorrowedEnvironmentVariables/UnresolvedEnvironmentVariableNames";

/**
 * A `Convex.BorrowedEnvironmentVariables` declaration whose `variables` map is
 * not a plain object, for example an `Output` or an Effect. The resource checks
 * the names when it is declared, so resolve the map in the stack first.
 *
 * @category Errors
 */
export class UnresolvedEnvironmentVariableNames extends Schema.TaggedError<UnresolvedEnvironmentVariableNames>()(
  "UnresolvedEnvironmentVariableNames",
  {},
) {
  /**
   * Marks this value as an `UnresolvedEnvironmentVariableNames` for runtime
   * guards.
   *
   * @category Type IDs
   */
  readonly [UnresolvedEnvironmentVariableNamesTypeId] =
    UnresolvedEnvironmentVariableNamesTypeId;

  /**
   * Returns `true` when the value is an `UnresolvedEnvironmentVariableNames`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is UnresolvedEnvironmentVariableNames {
    return Predicate.hasProperty(u, UnresolvedEnvironmentVariableNamesTypeId);
  }

  override get message() {
    return `Environment variable names must be known when declaring the resource.`;
  }
}

const UnreadableEnvironmentVariableTypeId =
  "~@confect/alchemy/BorrowedEnvironmentVariables/UnreadableEnvironmentVariable";

/**
 * A borrowed variable that the Convex list API did not return. The variable may
 * be absent or a hidden secret, so the resource refuses the whole map. To
 * overwrite the name either way, use a `Convex.EnvironmentVariable`.
 *
 * @category Errors
 */
export class UnreadableEnvironmentVariable extends Schema.TaggedError<UnreadableEnvironmentVariable>()(
  "UnreadableEnvironmentVariable",
  {
    /**
     * The variable's name.
     *
     * @category Errors
     */
    variableName: Schema.String,
  },
) {
  /**
   * Marks this value as an `UnreadableEnvironmentVariable` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [UnreadableEnvironmentVariableTypeId] =
    UnreadableEnvironmentVariableTypeId;

  /**
   * Returns `true` when the value is an `UnreadableEnvironmentVariable`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is UnreadableEnvironmentVariable {
    return Predicate.hasProperty(u, UnreadableEnvironmentVariableTypeId);
  }

  override get message() {
    return `Cannot borrow ${this.variableName}: Convex did not return its value.`;
  }
}

const BorrowedNameAddedTypeId =
  "~@confect/alchemy/BorrowedEnvironmentVariables/BorrowedNameAdded";

/**
 * A `Convex.BorrowedEnvironmentVariables` map that declares a name it did not
 * borrow when it was created. Borrowing a name requires adoption, which applies
 * only to a new resource, so declare the name in a separate map.
 *
 * @category Errors
 */
export class BorrowedNameAdded extends Schema.TaggedError<BorrowedNameAdded>()(
  "BorrowedNameAdded",
  {
    /**
     * The variable's name.
     *
     * @category Errors
     */
    variableName: Schema.String,
  },
) {
  /**
   * Marks this value as a `BorrowedNameAdded` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [BorrowedNameAddedTypeId] = BorrowedNameAddedTypeId;

  /**
   * Returns `true` when the value is a `BorrowedNameAdded`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is BorrowedNameAdded {
    return Predicate.hasProperty(u, BorrowedNameAddedTypeId);
  }

  override get message() {
    return `Borrow ${this.variableName} in a separate resource.`;
  }
}

const MissingOriginalValueTypeId =
  "~@confect/alchemy/BorrowedEnvironmentVariables/MissingOriginalValue";

/**
 * A borrowed variable whose original value is missing from the stack's state,
 * so the resource could not restore it. Restore the state, or set the value in
 * Convex and remove the resource from the state.
 *
 * @category Errors
 */
export class MissingOriginalValue extends Schema.TaggedError<MissingOriginalValue>()(
  "MissingOriginalValue",
  {
    /**
     * The variable's name.
     *
     * @category Errors
     */
    variableName: Schema.String,
  },
) {
  /**
   * Marks this value as a `MissingOriginalValue` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [MissingOriginalValueTypeId] = MissingOriginalValueTypeId;

  /**
   * Returns `true` when the value is a `MissingOriginalValue`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is MissingOriginalValue {
    return Predicate.hasProperty(u, MissingOriginalValueTypeId);
  }

  override get message() {
    return `Cannot restore ${this.variableName}: its original value is missing from the state.`;
  }
}

const UnavailableValueTypeId =
  "~@confect/alchemy/BorrowedEnvironmentVariables/UnavailableValue";

/**
 * A declared value that could not be read, such as a `Redacted` value that was
 * wiped before the deploy.
 *
 * @category Errors
 */
export class UnavailableValue extends Schema.TaggedError<UnavailableValue>()(
  "UnavailableValue",
  {
    /**
     * The variable's name.
     *
     * @category Errors
     */
    variableName: Schema.String,
  },
) {
  /**
   * Marks this value as an `UnavailableValue` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [UnavailableValueTypeId] = UnavailableValueTypeId;

  /**
   * Returns `true` when the value is an `UnavailableValue`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is UnavailableValue {
    return Predicate.hasProperty(u, UnavailableValueTypeId);
  }

  override get message() {
    return `Cannot set ${this.variableName}: its declared value is unavailable.`;
  }
}

const EnvironmentTargetChangeTypeId =
  "~@confect/alchemy/BorrowedEnvironmentVariables/EnvironmentTargetChange";

/**
 * A `Convex.BorrowedEnvironmentVariables` resource whose deployment URL
 * changed. The original values belong to the previous deployment, so declare a
 * separate resource for the new target.
 *
 * @category Errors
 */
export class EnvironmentTargetChange extends Schema.TaggedError<EnvironmentTargetChange>()(
  "EnvironmentTargetChange",
  {
    /**
     * The URL of the deployment the resource borrowed from.
     *
     * @category Errors
     */
    url: Schema.String,
  },
) {
  /**
   * Marks this value as an `EnvironmentTargetChange` for runtime guards.
   *
   * @category Type IDs
   */
  readonly [EnvironmentTargetChangeTypeId] = EnvironmentTargetChangeTypeId;

  /**
   * Returns `true` when the value is an `EnvironmentTargetChange`.
   *
   * **When to use**
   *
   * Use when the error may come from another copy of `@confect/alchemy` or
   * another realm, where `instanceof` does not recognize it.
   *
   * @category Guards
   */
  static is(u: unknown): u is EnvironmentTargetChange {
    return Predicate.hasProperty(u, EnvironmentTargetChangeTypeId);
  }

  override get message() {
    return `A change of environment target requires a separate resource.`;
  }
}

type NameError = ConflictingEnvironmentNames | ReservedEnvironmentVariableName;

const checkNames = (
  names: ReadonlyArray<string>,
): Result.Result<void, NameError> => {
  if (Array.contains(names, "Type") && Array.contains(names, "FQN")) {
    return Result.fail(
      ConflictingEnvironmentNames.make({ names: ["Type", "FQN"] }),
    );
  }
  const reserved = Array.findFirst(names, (name) =>
    Array.contains(
      ["__proto__", "__redacted__", "__date__", "__bytes__"],
      name,
    ),
  );
  return Option.isSome(reserved)
    ? Result.fail(
        ReservedEnvironmentVariableName.make({ variableName: reserved.value }),
      )
    : Result.void;
};

const declarationNames = (
  props: unknown,
): Result.Result<void, NameError | UnresolvedEnvironmentVariableNames> => {
  if (!Predicate.hasProperty(props, "variables")) {
    return Result.fail(UnresolvedEnvironmentVariableNames.make({}));
  }
  const variables = props.variables;
  if (
    !Predicate.isObject(variables) ||
    Array.isArray(variables) ||
    Effect.isEffect(variables) ||
    Output.isOutput(variables)
  ) {
    return Result.fail(UnresolvedEnvironmentVariableNames.make({}));
  }
  return checkNames(Rec.keys(variables));
};

const resourceClass = Resource<BorrowedEnvironmentVariables>(
  "Convex.BorrowedEnvironmentVariables",
);
function checkedResource<R = never>(
  id: string,
  props:
    | PropsInput<BorrowedEnvironmentVariablesProps>
    | Effect.Effect<PropsInput<BorrowedEnvironmentVariablesProps>, never, R>,
): Effect.Effect<BorrowedEnvironmentVariables, never, Providers | R>;
function checkedResource<const Methods extends { readonly [key: string]: any }>(
  methods: Methods,
): typeof resourceClass & Methods;
function checkedResource<
  Methods extends { readonly [key: string]: any },
  R = never,
>(
  id: string | Methods,
  props?:
    | PropsInput<BorrowedEnvironmentVariablesProps>
    | Effect.Effect<PropsInput<BorrowedEnvironmentVariablesProps>, never, R>,
) {
  if (typeof id !== "string") {
    return Object.assign(BorrowedEnvironmentVariables, id);
  }
  if (props === undefined) {
    return Effect.die(UnresolvedEnvironmentVariableNames.make({}));
  }
  return resourceClass(
    id,
    Effect.gen(function* () {
      const input = Effect.isEffect(props) ? yield* props : props;
      yield* Effect.fromResult(declarationNames(input)).pipe(Effect.orDie);
      return input;
    }),
  );
}

/**
 * Declares environment variables that a stack borrows: it sets existing,
 * readable variables to the declared values and restores their original values
 * when it releases them.
 *
 * **When to use**
 *
 * Use when the previous values must come back after the stack stops managing
 * them. To create a variable or overwrite one without restoring it, use
 * `Convex.EnvironmentVariable`.
 *
 * **Details**
 *
 * A new resource must be authorized with Alchemy adoption, such as
 * `adopt(true)`, before it takes over the declared names. Otherwise the deploy
 * fails with Alchemy's `OwnedBySomeoneElse`, or with `AdoptionRequired` when
 * any of its props, such as its deployment, key, or a variable's value,
 * resolves only during the apply. Setting `variables` to `{}` releases every
 * name and restores its original value.
 *
 * **Gotchas**
 *
 * - A name that the Convex list API does not return may be absent or a hidden
 *   secret. The resource then refuses the whole map with
 *   `UnreadableEnvironmentVariable`, even with adoption.
 * - Adoption applies to a new resource. To borrow another name later, declare a
 *   separate `Convex.BorrowedEnvironmentVariables`.
 * - A borrowed map cannot follow its deployment to a new URL, because the
 *   original values belong to the previous deployment.
 * - A map with both `Type` and `FQN` fails with `ConflictingEnvironmentNames`,
 *   and the names `__proto__`, `__redacted__`, `__date__`, and `__bytes__` fail
 *   with `ReservedEnvironmentVariableName`.
 * - The names must be known when the resource is declared. A `variables` map that
 *   is itself an `Output` or Effect fails with
 *   `UnresolvedEnvironmentVariableNames`.
 *
 * @category Resources
 */
export const BorrowedEnvironmentVariables: typeof resourceClass = Object.assign(
  checkedResource,
  resourceClass,
  Effectable.Prototype<Effect.Effect<typeof resourceClass>>({
    label: "Convex.BorrowedEnvironmentVariables",
    evaluate: () => Effect.succeed(BorrowedEnvironmentVariables),
  }),
);

const readable = (values: Values, name: string) =>
  Rec.has(values, name) &&
  Redacted.isRedacted(values[name]) &&
  Result.isSuccess(Result.try(() => Redacted.value(values[name])));

const select = <E>(
  values: Values,
  names: ReadonlyArray<string>,
  missing: (variableName: string) => E,
): Result.Result<Values, E> => {
  const absent = Array.findFirst(names, (name) => !readable(values, name));
  return Option.isSome(absent)
    ? Result.fail(missing(absent.value))
    : Result.succeed(
        Rec.fromEntries(
          Array.map(names, (name) => [name, values[name]] as const),
        ),
      );
};

const unreadable = (variableName: string) =>
  UnreadableEnvironmentVariable.make({ variableName });

const ownedNames = (borrow: Borrow | undefined) =>
  borrow === undefined || borrow._tag === "Released"
    ? []
    : Rec.keys(borrow.originals);

/**
 * The deployment, key, and values a borrowed map should apply, with every value
 * `Redacted`.
 *
 * @internal
 */
export interface Desired {
  readonly url: string;
  readonly deployKey: Secret;
  readonly variables: Values;
}

/**
 * What applying a borrowed map changes.
 *
 * - `claiming`: the map starts borrowing names it did not manage before.
 * - `changes`: the writes that set declared values and restore released ones.
 * - `attributes`: the attributes after the writes.
 * - `during`: the attributes to record while the writes are in flight, which can
 *   restore every name the writes may touch.
 *
 * @internal
 */
export interface Edit {
  readonly claiming: boolean;
  readonly changes: Values;
  readonly attributes: BorrowedEnvironmentVariablesAttributes;
  readonly during: BorrowedEnvironmentVariablesAttributes;
}

/**
 * Computes how to apply a borrowed map from the deployment's `live` values and
 * the resource's saved `borrow`.
 *
 * @internal
 */
export const decide = (
  desired: Desired,
  live: Values,
  saved: Borrow | undefined,
): Result.Result<
  Edit,
  | UnreadableEnvironmentVariable
  | BorrowedNameAdded
  | MissingOriginalValue
  | UnavailableValue
> =>
  Result.gen(function* () {
    const names = Rec.keys(desired.variables);
    const fresh = (claiming: boolean) =>
      select(live, names, unreadable).pipe(
        Result.map((current) => ({
          names,
          originals: current,
          applied: current,
          claiming,
        })),
      );
    const basis = yield* Borrow.$match(saved ?? Borrow.Released(), {
      Adopting: ({ originals }) => {
        if (names.length === 0) {
          return Result.succeed({
            names,
            originals: {},
            applied: {},
            claiming: false,
          });
        }
        const added = Array.findFirst(
          names,
          (name) => !Rec.has(originals, name),
        );
        return Option.isSome(added)
          ? Result.fail(BorrowedNameAdded.make({ variableName: added.value }))
          : fresh(true);
      },
      Managing: ({ originals, applied }) =>
        Result.succeed({
          names: Rec.keys(originals),
          originals,
          applied,
          claiming: false,
        }),
      Released: () =>
        saved === undefined && names.length > 0
          ? fresh(true)
          : Result.succeed({
              names: [],
              originals: {},
              applied: {},
              claiming: false,
            }),
    });
    const owned = Rec.keys(basis.originals);
    yield* select(live, Array.union(names, owned), unreadable);
    const added = Array.findFirst(
      names,
      (name) => !Array.contains(owned, name),
    );
    if (Option.isSome(added)) {
      return yield* Result.fail(
        BorrowedNameAdded.make({ variableName: added.value }),
      );
    }
    const originals = yield* select(basis.originals, owned, (variableName) =>
      MissingOriginalValue.make({ variableName }),
    );
    yield* select(desired.variables, names, (variableName) =>
      UnavailableValue.make({ variableName }),
    );
    const changes = Rec.fromEntries(
      Array.flatMap(owned, (name) => {
        const value = Rec.has(desired.variables, name)
          ? desired.variables[name]
          : originals[name];
        return Redacted.value(value) === Redacted.value(live[name])
          ? []
          : [[name, value] as const];
      }),
    );
    return {
      claiming: basis.claiming,
      changes,
      attributes: {
        url: desired.url,
        names,
        borrow:
          names.length === 0
            ? Borrow.Released()
            : Borrow.Managing({
                originals: yield* select(originals, names, (variableName) =>
                  MissingOriginalValue.make({ variableName }),
                ),
                applied: desired.variables,
                deployKey: desired.deployKey,
              }),
      },
      during: {
        url: desired.url,
        names: basis.names,
        borrow: Borrow.Managing({
          originals: basis.originals,
          applied: basis.applied,
          deployKey:
            saved?._tag === "Managing" ? saved.deployKey : desired.deployKey,
        }),
      },
    } satisfies Edit;
  });

const desiredOf = (
  url: string,
  props: BorrowedEnvironmentVariablesProps,
): Desired => ({
  url,
  deployKey: props.deployKey,
  variables: Rec.map(props.variables, (value) =>
    typeof value === "string" ? Redacted.make(value) : value,
  ),
});

/**
 * Effect that builds the Alchemy provider for
 * `Convex.BorrowedEnvironmentVariables`, which calls the Convex deployment API
 * through the `HttpClient` in context.
 *
 * **When to use**
 *
 * Use to assemble a custom provider layer. `Convex.providers()` already
 * installs it.
 *
 * @category Providers
 */
export const provider = Effect.gen(function* () {
  const { deployment } = yield* Platform.make;
  const listed = (
    url: string,
    deployKey: Secret,
    names: ReadonlyArray<string>,
  ) =>
    names.length > 0
      ? deployment(url, deployKey).pipe(
          Effect.flatMap((client) => client.listEnvironmentVariables),
          Effect.map((listing): Values => listing.environmentVariables),
        )
      : Effect.succeed<Values>({});
  return {
    list: () => Effect.succeed([]),
    read: Effect.fn("Convex.BorrowedEnvironmentVariables.read")(function* ({
      olds,
      output,
      fqn,
      instanceId,
    }) {
      if (output === undefined) {
        const entry = yield* Journal.inspect(
          { fqn, instanceId, type: BorrowedEnvironmentVariables.Type },
          olds,
        );
        if (entry._tag !== "Unrecorded") {
          return undefined;
        }
      }
      const target = yield* Effect.fromResult(
        authorize(olds.deployment, olds.deployKey, "opaque"),
      );
      const names = output?.names ?? Rec.keys(olds.variables);
      yield* Effect.fromResult(checkNames(names));
      if (output === undefined && names.length === 0) {
        return undefined;
      }
      const live = yield* listed(target.url, olds.deployKey, names);
      const current = yield* Effect.fromResult(select(live, names, unreadable));
      if (output === undefined) {
        return Unowned({
          url: target.url,
          names: [],
          borrow: Borrow.Adopting({ originals: current }),
        });
      }
      if (output.borrow._tag !== "Managing") {
        return { ...output, url: target.url };
      }
      return {
        url: target.url,
        names,
        borrow: Borrow.Managing({
          originals: yield* Effect.fromResult(
            select(output.borrow.originals, names, (variableName) =>
              MissingOriginalValue.make({ variableName }),
            ),
          ),
          applied: current,
          deployKey: olds.deployKey,
        }),
      };
    }),
    diff: Effect.fn("Convex.BorrowedEnvironmentVariables.diff")(function* ({
      news,
      output,
    }) {
      if (!isResolved(news)) {
        return;
      }
      const target = yield* Effect.fromResult(
        authorize(news.deployment, news.deployKey, "opaque"),
      );
      const names = Rec.keys(news.variables);
      yield* Effect.fromResult(checkNames(names));
      if (output === undefined) {
        return;
      }
      if (output.url !== target.url) {
        return yield* EnvironmentTargetChange.make({ url: output.url });
      }
      const live = yield* listed(
        target.url,
        news.deployKey,
        Array.union(names, ownedNames(output.borrow)),
      );
      const edit = yield* Effect.fromResult(
        decide(desiredOf(target.url, news), live, output.borrow),
      );
      if (!Rec.isEmptyRecord(edit.changes)) {
        return { action: "update" as const };
      }
    }),
    reconcile: Effect.fn("Convex.BorrowedEnvironmentVariables.reconcile")(
      function* ({ news, output, olds, fqn, instanceId }) {
        const owner = {
          fqn,
          instanceId,
          type: BorrowedEnvironmentVariables.Type,
        };
        const target = yield* Effect.fromResult(
          authorize(news.deployment, news.deployKey, "opaque"),
        );
        if (output !== undefined && output.url !== target.url) {
          return yield* EnvironmentTargetChange.make({ url: output.url });
        }
        const names = Rec.keys(news.variables);
        yield* Effect.fromResult(checkNames(names));
        const live = yield* listed(
          target.url,
          news.deployKey,
          Array.union(names, ownedNames(output?.borrow)),
        );
        const edit = yield* Effect.fromResult(
          decide(desiredOf(target.url, news), live, output?.borrow),
        );
        if (
          edit.claiming &&
          output === undefined &&
          !(yield* Journal.mayAdopt(owner))
        ) {
          return yield* AdoptionRequired.make({
            resource: BorrowedEnvironmentVariables.Type,
            existingName: names[0],
          });
        }
        if (Rec.isEmptyRecord(edit.changes)) {
          return edit.attributes;
        }
        const journal = yield* Journal.open(owner, "apply");
        const previous = olds ?? news;
        const rollback: Journal.Snapshot =
          output !== undefined && output.borrow._tag === "Managing"
            ? {
                props: {
                  ...previous,
                  deployment: { ...previous.deployment, url: output.url },
                  deployKey: output.borrow.deployKey,
                  variables: output.borrow.applied,
                },
                attr: { ...output },
              }
            : {
                props: { ...news },
                attr: {
                  url: target.url,
                  names: [],
                  borrow: Borrow.Adopting({
                    originals:
                      edit.during.borrow._tag === "Managing"
                        ? edit.during.borrow.originals
                        : {},
                  }),
                },
              };
        yield* Journal.attempt(
          journal,
          { props: { ...news }, attr: edit.during },
          rollback,
          () =>
            deployment(target.url, news.deployKey).pipe(
              Effect.flatMap((client) =>
                client.updateEnvironmentVariables(edit.changes),
              ),
            ),
        );
        return edit.attributes;
      },
    ),
    delete: Effect.fn("Convex.BorrowedEnvironmentVariables.delete")(function* ({
      output,
      fqn,
      instanceId,
    }) {
      if (output.borrow._tag !== "Managing") {
        return;
      }
      const deployKey = output.borrow.deployKey;
      const target = yield* Effect.fromResult(
        authorize({ url: output.url }, deployKey, "opaque"),
      );
      const live = yield* listed(
        target.url,
        deployKey,
        ownedNames(output.borrow),
      ).pipe(Effect.catchTag("NotFound", () => Effect.undefined));
      if (live === undefined) {
        return;
      }
      const edit = yield* Effect.fromResult(
        decide(
          { url: target.url, deployKey, variables: {} },
          live,
          output.borrow,
        ),
      );
      if (Rec.isEmptyRecord(edit.changes)) {
        return;
      }
      yield* Journal.open(
        { fqn, instanceId, type: BorrowedEnvironmentVariables.Type },
        "delete",
      );
      yield* deployment(target.url, deployKey).pipe(
        Effect.flatMap((client) =>
          client.updateEnvironmentVariables(edit.changes),
        ),
        Effect.catchTag("NotFound", () => Effect.void),
      );
    }),
  } satisfies ProviderServiceInput<BorrowedEnvironmentVariables>;
});

/**
 * Layer that registers {@link provider} as the Alchemy provider for
 * `Convex.BorrowedEnvironmentVariables`.
 *
 * **When to use**
 *
 * Use to assemble a custom provider collection. `Convex.providers()` already
 * includes this layer.
 *
 * @category Layers
 */
export const layer = Provider.effect(BorrowedEnvironmentVariables, provider);
