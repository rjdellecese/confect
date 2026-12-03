import * as IdScope from "./IdScope";
import type {
  GenericId as ConvexGenericId,
  GenericValidator,
  PropertyValidators,
  Validator,
  VAny,
  VArray,
  VBoolean,
  VBytes,
  VFloat64,
  VId,
  VInt64,
  VLiteral,
  VNull,
  VObject,
  VRecord,
  VString,
  VUnion,
} from "convex/values";
import { v } from "convex/values";
import { pipe } from "effect/Function";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Number from "effect/Number";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import * as String from "effect/String";

import * as GenericId from "./GenericId";
import type {
  IsAny,
  IsOptional,
  IsRecord,
  IsRecursive,
  IsUnion,
  TypeError,
  UnionToTuple,
} from "./Types";

// Args

/**
 * @internal
 */
export const compileArgsSchema = <ConfectValue, ConvexValue>(
  argsSchema: Schema.Codec<ConfectValue, ConvexValue>,
  scope: IdScope.IdScope = IdScope.app,
): PropertyValidators => {
  const ast = Schema.toEncoded(argsSchema).ast;

  return pipe(
    ast,
    Match.value,
    Match.tag("Objects", (objectsAst) =>
      Array.isReadonlyArrayEmpty(objectsAst.indexSignatures)
        ? handlePropertySignatures(objectsAst, scope)
        : Effect.fail(IndexSignaturesAreNotSupportedError.make()),
    ),
    Match.orElse(() => Effect.fail(TopLevelMustBeObjectError.make())),
    Effect.runSync,
  );
};

// Returns

/**
 * @internal
 */
export const compileReturnsSchema = <ConfectValue, ConvexValue>(
  schema: Schema.Codec<ConfectValue, ConvexValue>,
  scope: IdScope.IdScope = IdScope.app,
): GenericValidator =>
  Effect.runSync(compileAst(Schema.toEncoded(schema).ast, false, scope));

// Table

/**
 * Convert a table `Schema` to a table `Validator`.
 *
 * @internal
 */
export type TableSchemaToTableValidator<
  TableSchema extends Schema.Codec<any, any>,
> =
  ValueToValidator<TableSchema["Encoded"]> extends infer Vd extends
    | VObject<any, any, any, any>
    | VUnion<any, any, any, any>
    ? Vd
    : never;

declare const IdValidatorTypeId: unique symbol;
type LocalId<Name extends string> = VId<ConvexGenericId<Name>>;
type DeployedId<Original, Name extends string, Owner, Scope> = Original & {
  readonly [IdValidatorTypeId]: IdScope.IdScope extends Scope
    ? LocalId<Name> | VString
    : [Owner, Scope] extends [Scope, Owner]
      ? LocalId<Name>
      : Owner extends Scope
        ? LocalId<Name> | VString
        : Scope extends Owner
          ? LocalId<Name> | VString
          : VString;
};

type WireValue<Value, Scope> =
  IsAny<Value> extends true
    ? any
    : Value extends ConvexGenericId<infer Name>
      ? Value extends {
          readonly "~@confect/core/ScopedId": {
            readonly table: infer Table extends string;
            readonly scope: infer Owner;
          };
        }
        ? DeployedId<Value, Table, Owner, Scope>
        : DeployedId<Value, Name, IdScope.App, Scope>
      : Value extends
            | string
            | number
            | boolean
            | bigint
            | undefined
            | null
            | ArrayBuffer
        ? Value
        : [Extract<keyof Value, ConvexGenericId<string>>] extends [never]
          ? { [K in keyof Value]: WireValue<Value[K], Scope> }
          : {
              [
                K in keyof Value as K extends ConvexGenericId<string>
                  ? WireValue<K, Scope>
                  : K
              ]: WireValue<Value[K], Scope>;
            };

type EmittedValidator<Value, Scope> =
  IsRecursive<Value> extends true
    ? VAny
    : ValueToValidator<WireValue<Value, Scope>>;

export type EmittedTableValidator<
  TableSchema extends Schema.Codec<any, any>,
  Scope extends IdScope.IdScope,
> =
  EmittedValidator<TableSchema["Encoded"], Scope> extends infer Vd extends
    | VObject<any, any, any, any>
    | VUnion<any, any, any, any>
    | VAny
    ? Vd
    : never;

/**
 * @internal
 */
export const compileTableSchema = <
  TableSchema extends Schema.Codec<any, any>,
  const Scope extends IdScope.IdScope = IdScope.App,
>(
  schema: TableSchema,
  ...[scope]: IdScope.Args<Scope>
): EmittedTableValidator<TableSchema, Scope> => {
  const ast = Schema.toEncoded(schema).ast;

  const validator = pipe(
    ast,
    Match.value,
    Match.tag("Objects", (objectsAst) =>
      Array.isReadonlyArrayEmpty(objectsAst.indexSignatures)
        ? compileAst(objectsAst, false, scope)
        : Effect.fail(IndexSignaturesAreNotSupportedError.make()),
    ),
    Match.tag("Union", (unionAst) => compileAst(unionAst, false, scope)),
    Match.orElse(() => Effect.fail(TopLevelMustBeObjectOrUnionError.make())),
    Effect.runSync,
  );
  return validator as EmittedTableValidator<TableSchema, Scope>;
};

// Compiler

/**
 * @internal
 */
export type ReadonlyValue =
  | string
  | number
  | bigint
  | boolean
  | ArrayBuffer
  | ReadonlyArrayValue
  | ReadonlyRecordValue
  | null;

type ReadonlyArrayValue = ReadonlyArray<ReadonlyValue>;

/**
 * @internal
 */
export type ReadonlyRecordValue = {
  readonly [key: string]: ReadonlyValue | undefined;
};

type DeployedIdType<T> = T extends {
  readonly [IdValidatorTypeId]: { readonly type: infer Value extends string };
}
  ? Value
  : T;

type MutableValue<T> =
  T extends ConvexGenericId<string>
    ? DeployedIdType<T>
    : T extends ReadonlyArray<infer El>
      ? Array<MutableValue<El>>
      : T extends ReadonlyRecordValue
        ? [Extract<keyof T, { [IdValidatorTypeId]: unknown }>] extends [never]
          ? { -readonly [K in keyof T]: MutableValue<Exclude<T[K], undefined>> }
          : Record<DeployedIdType<keyof T>, MutableValue<T[keyof T]>>
        : T;

/**
 * @internal
 */
export type ValueToValidator<Vl> = [Vl] extends [never]
  ? never
  : IsAny<Vl> extends true
    ? VAny
    : [Vl] extends [string | number | bigint | boolean | null | ArrayBuffer]
      ? ConvertValueToValidator<Vl>
      : IsRecursive<Vl> extends true
        ? VAny
        : [Vl] extends [ReadonlyValue]
          ? ConvertValueToValidator<Vl>
          : TypeError<"Provided value is not a valid Convex value", Vl>;

type OptionalValue<Vl, Optionality> = Optionality extends "optional"
  ? Vl | undefined
  : Vl;

type ConvertValueToValidator<
  Vl,
  Optionality extends "required" | "optional" = "required",
> = [Vl] extends [never]
  ? never
  : IsAny<Vl> extends true
    ? VAny<any, Optionality>
    : [Vl] extends [null]
      ? VNull<OptionalValue<null, Optionality>, Optionality>
      : [Vl] extends [boolean]
        ? [boolean] extends [Vl]
          ? VBoolean<OptionalValue<boolean, Optionality>, Optionality>
          : VLiteral<OptionalValue<Vl, Optionality>, Optionality>
        : IsUnion<Vl> extends true
          ? UnionValueToValidator<Vl, Optionality>
          : [Vl] extends [number]
            ? [number] extends [Vl]
              ? VFloat64<OptionalValue<number, Optionality>, Optionality>
              : VLiteral<OptionalValue<Vl, Optionality>, Optionality>
            : [Vl] extends [bigint]
              ? [bigint] extends [Vl]
                ? VInt64<OptionalValue<bigint, Optionality>, Optionality>
                : VLiteral<OptionalValue<Vl, Optionality>, Optionality>
              : [Vl] extends [string]
                ? StringValueToValidator<Vl, Optionality>
                : [Vl] extends [ArrayBuffer]
                  ? VBytes<OptionalValue<ArrayBuffer, Optionality>, Optionality>
                  : IsRecursive<Vl> extends true
                    ? VAny<any, Optionality>
                    : Vl extends ReadonlyArray<infer El>
                      ? VArray<
                          OptionalValue<MutableValue<Array<El>>, Optionality>,
                          ConvertValueToValidator<El>,
                          Optionality
                        >
                      : Vl extends object
                        ? ObjectValueToValidator<Vl, Optionality>
                        : never;

type StringValueToValidator<
  Vl,
  Optionality extends "required" | "optional",
> = Vl extends {
  readonly [IdValidatorTypeId]: infer V extends VId<any> | VString;
}
  ? Optionality extends "optional"
    ? ReturnType<typeof v.optional<V>>
    : V
  : Vl extends ConvexGenericId<string>
    ? VId<OptionalValue<Vl, Optionality>, Optionality>
    : [string] extends [Vl]
      ? VString<OptionalValue<string, Optionality>, Optionality>
      : VLiteral<OptionalValue<Vl, Optionality>, Optionality>;

type ObjectValueToValidator<Vl, Optionality extends "required" | "optional"> = (
  IsRecord<Vl> extends true
    ? true
    : [keyof Vl] extends [never]
      ? false
      : keyof Vl extends ConvexGenericId<string>
        ? true
        : IsRecord<MutableValue<Vl>>
) extends true
  ? ValueToValidator<Vl[keyof Vl]> extends infer VdValue extends
      RecordValueValidator
    ? VRecord<
        OptionalValue<MutableValue<Vl>, Optionality>,
        keyof Vl extends ConvexGenericId<string>
          ? StringValueToValidator<keyof Vl, "required">
          : VString,
        VdValue,
        Optionality
      >
    : never
  : ObjectFieldsToValidators<Vl> extends infer VdFields extends Record<
        string,
        any
      >
    ? VObject<
        OptionalValue<MutableValue<Vl>, Optionality>,
        VdFields,
        Optionality
      >
    : never;

type RecordValueValidator = Validator<any, "required", any>;

type ObjectFieldsToValidators<Vl> = {
  -readonly [K in keyof Vl]-?: IsAny<Vl[K]> extends true
    ? IsOptional<Vl, K> extends true
      ? VAny<any, "optional">
      : VAny
    : undefined extends Vl[K]
      ? OptionalValueToValidator<Vl[K]>
      : [Vl[K]] extends [ReadonlyValue]
        ? ConvertValueToValidator<Vl[K]>
        : never;
};

/**
 * @internal
 */
export type UndefinedOrValueToValidator<Vl extends ReadonlyValue | undefined> =
  undefined extends Vl
    ? OptionalValueToValidator<Vl>
    : [Vl] extends [ReadonlyValue]
      ? ValueToValidator<Vl>
      : never;

type UnionValueToValidator<Vl, Optionality extends "required" | "optional"> =
  IsRecursive<Vl> extends true
    ? VAny<any, Optionality>
    : VUnion<
        OptionalValue<MutableValue<Vl>, Optionality>,
        ValueTupleToValidatorTuple<UnionToTuple<Vl>>,
        Optionality
      >;

type ValueTupleToValidatorTuple<
  VlTuple extends ReadonlyArray<unknown>,
  Acc extends Array<GenericValidator & { readonly isOptional: "required" }> =
    [],
> = VlTuple extends
  | [true, false, ...infer VlRest]
  | [false, true, ...infer VlRest]
  ? ValueTupleToValidatorTuple<VlRest, [...Acc, VBoolean]>
  : VlTuple extends [infer Vl, ...infer VlRest]
    ? ValueTupleToValidatorTuple<VlRest, [...Acc, ConvertValueToValidator<Vl>]>
    : Acc;

type OptionalValueToValidator<Vl> = [Vl] extends [
  (infer Val extends ReadonlyValue) | undefined,
]
  ? ConvertValueToValidator<Val, "optional">
  : never;

/**
 * @internal
 */
export const compileSchema = <
  T,
  E,
  const Scope extends IdScope.IdScope = IdScope.App,
>(
  schema: Schema.Codec<T, E>,
  ...[scope]: IdScope.Args<Scope>
): EmittedValidator<E, Scope> =>
  Effect.runSync(
    compileAst(Schema.toEncoded(schema).ast, false, scope),
  ) as EmittedValidator<E, Scope>;

/**
 * @internal
 */
export const isRecursive = (ast: SchemaAST.AST): boolean =>
  pipe(
    ast,
    Match.value,
    Match.tag(
      "Literal",
      "Null",
      "Boolean",
      "String",
      "Number",
      "BigInt",
      "Unknown",
      "Any",
      "Declaration",
      "UniqueSymbol",
      "Symbol",
      "Undefined",
      "Void",
      "Never",
      "Enum",
      "TemplateLiteral",
      "ObjectKeyword",
      () => false,
    ),
    Match.tag("Union", ({ types }) =>
      Array.some(types, (type) => isRecursive(type)),
    ),
    Match.tag("Objects", ({ propertySignatures }) =>
      Array.some(propertySignatures, ({ type }) => isRecursive(type)),
    ),
    Match.tag(
      "Arrays",
      ({ elements, rest }) =>
        Array.some(elements, (element) => isRecursive(element)) ||
        Array.some(rest, (element) => isRecursive(element)),
    ),
    Match.tag("Suspend", () => true),
    Match.exhaustive,
  );

/**
 * @internal
 */
export const compileAst = (
  ast: SchemaAST.AST,
  isOptionalPropertyOfTypeLiteral = false,
  scope: IdScope.IdScope = IdScope.app,
): Effect.Effect<
  GenericValidator,
  | UnsupportedSchemaTypeError
  | UnsupportedPropertySignatureKeyTypeError
  | IndexSignaturesAreNotSupportedError
  | MixedIndexAndPropertySignaturesAreNotSupportedError
  | OptionalTupleElementsAreNotSupportedError
  | EmptyTupleIsNotSupportedError
  | EmptyUnionIsNotSupportedError
> =>
  isRecursive(ast)
    ? Effect.succeed(v.any())
    : pipe(
        ast,
        Match.value,
        Match.tag("Literal", ({ literal }) =>
          pipe(
            literal,
            Match.value,
            Match.whenOr(
              Match.string,
              Match.number,
              Match.bigint,
              Match.boolean,
              (l) => v.literal(l),
            ),
            Match.exhaustive,
            Effect.succeed,
          ),
        ),
        Match.tag("Null", () => Effect.succeed(v.null())),
        Match.tag("Boolean", () => Effect.succeed(v.boolean())),
        Match.tag("String", (stringAst) =>
          GenericId.tableName(stringAst).pipe(
            Option.match({
              onNone: () => Effect.succeed(v.string()),
              onSome: (tableName) =>
                Effect.succeed(
                  GenericId.scope(stringAst) === scope
                    ? v.id(tableName)
                    : v.string(),
                ),
            }),
          ),
        ),
        Match.tag("Number", () => Effect.succeed(v.float64())),
        Match.tag("BigInt", () => Effect.succeed(v.int64())),
        Match.tag("Union", (unionAst) =>
          handleUnion(unionAst, isOptionalPropertyOfTypeLiteral, scope),
        ),
        Match.tag("Objects", (objectsAst) => handleObjects(objectsAst, scope)),
        Match.tag("Arrays", (arraysAst) => handleArrays(arraysAst, scope)),
        Match.tag("Unknown", "Any", () => Effect.succeed(v.any())),
        Match.tag("Declaration", (declaration) =>
          Effect.mapBoth(
            declaration.run(declaration.typeParameters)(
              new ArrayBuffer(0),
              declaration,
              {},
            ),
            {
              onSuccess: () => v.bytes(),
              onFailure: () =>
                UnsupportedSchemaTypeError.make({
                  schemaType: declaration._tag,
                }),
            },
          ),
        ),
        Match.tag("Suspend", () => Effect.succeed(v.any())),
        Match.tag(
          "UniqueSymbol",
          "Symbol",
          "Undefined",
          "Void",
          "Never",
          "Enum",
          "TemplateLiteral",
          "ObjectKeyword",
          () =>
            Effect.fail(
              UnsupportedSchemaTypeError.make({
                schemaType: ast._tag,
              }),
            ),
        ),
        Match.exhaustive,
      );

const handleUnion = (
  { types }: SchemaAST.Union,
  isOptionalPropertyOfTypeLiteral: boolean,
  scope: IdScope.IdScope,
) => handleUnionTypes(types, isOptionalPropertyOfTypeLiteral, scope);

const handleUnionTypes = Effect.fnUntraced(function* (
  types: SchemaAST.Union["types"],
  isOptionalPropertyOfTypeLiteral: boolean,
  scope: IdScope.IdScope,
) {
  const members = isOptionalPropertyOfTypeLiteral
    ? Array.filter(types, Predicate.not(SchemaAST.isUndefined))
    : types;

  const [firstValidator, secondValidator, ...restValidators] =
    yield* Effect.all(
      Array.map(members, (type) => compileAst(type, false, scope)),
      { concurrency: 1 },
    );

  if (firstValidator === undefined) {
    return yield* EmptyUnionIsNotSupportedError.make();
  } else if (secondValidator === undefined) {
    return firstValidator;
  } else {
    return v.union(firstValidator, secondValidator, ...restValidators);
  }
});

const handleObjects = (objectsAst: SchemaAST.Objects, scope: IdScope.IdScope) =>
  pipe(
    objectsAst.indexSignatures,
    Array.head,
    Option.match({
      onNone: () =>
        Effect.map(handlePropertySignatures(objectsAst, scope), v.object),
      onSome: ({ parameter, type }) =>
        pipe(
          objectsAst.propertySignatures,
          Array.head,
          Option.match({
            onNone: () =>
              Effect.map(
                Effect.all(
                  {
                    parameter_: compileAst(parameter, false, scope),
                    type_: compileAst(type, false, scope),
                  },
                  { concurrency: 1 },
                ),
                ({ parameter_, type_ }) => v.record(parameter_, type_),
              ),
            onSome: () =>
              Effect.fail(
                MixedIndexAndPropertySignaturesAreNotSupportedError.make(),
              ),
          }),
        ),
    }),
  );

const handleArrays = (
  { elements, rest }: SchemaAST.Arrays,
  scope: IdScope.IdScope,
) => handleArrayElements(elements, rest, scope);

const elementToValidator = (element: SchemaAST.AST, scope: IdScope.IdScope) =>
  SchemaAST.isOptional(element)
    ? Effect.fail(OptionalTupleElementsAreNotSupportedError.make())
    : compileAst(element, false, scope);

const handleArrayElements = Effect.fnUntraced(function* (
  elements: SchemaAST.Arrays["elements"],
  rest: SchemaAST.Arrays["rest"],
  scope: IdScope.IdScope,
) {
  const [f, s, ...r] = elements;

  const arrayItemsValidator = yield* f === undefined
    ? pipe(
        rest,
        Array.head,
        Option.match({
          onNone: () => Effect.fail(EmptyTupleIsNotSupportedError.make()),
          onSome: (type) => compileAst(type, false, scope),
        }),
      )
    : s === undefined
      ? elementToValidator(f, scope)
      : Effect.gen(function* () {
          const firstValidator = yield* elementToValidator(f, scope);
          const secondValidator = yield* elementToValidator(s, scope);
          const restValidators = yield* Effect.forEach(
            r,
            (element) => elementToValidator(element, scope),
            {
              concurrency: 1,
            },
          );

          return v.union(firstValidator, secondValidator, ...restValidators);
        });

  return v.array(arrayItemsValidator);
});

const handlePropertySignatures = (
  objectsAst: SchemaAST.Objects,
  scope: IdScope.IdScope,
) =>
  pipe(
    objectsAst.propertySignatures,
    Effect.forEach(
      ({ type, name }) => {
        const isOptional = SchemaAST.isOptional(type);
        if (String.isString(name)) {
          // Somehow, somewhere, keys of type number are being coerced to strings…
          return Option.match(Number.parse(name), {
            onNone: () =>
              Effect.gen(function* () {
                const validator = yield* compileAst(type, isOptional, scope);

                return [
                  name,
                  isOptional ? v.optional(validator) : validator,
                ] as const;
              }),
            onSome: (number) =>
              Effect.fail(
                UnsupportedPropertySignatureKeyTypeError.make({
                  propertyKey: number,
                }),
              ),
          });
        } else {
          return Effect.fail(
            UnsupportedPropertySignatureKeyTypeError.make({
              propertyKey: name,
            }),
          );
        }
      },
      { concurrency: 1 },
    ),
    Effect.map((entries) => Record.fromEntries(Array.reverse(entries))),
  );

// Errors

const TopLevelMustBeObjectErrorTypeId =
  "~@confect/core/SchemaToValidator/TopLevelMustBeObjectError";

/**
 * @internal
 */
export class TopLevelMustBeObjectError extends Schema.TaggedError<TopLevelMustBeObjectError>()(
  "TopLevelMustBeObjectError",
  {},
) {
  /**
   * Marks this value as a non-object top-level schema error for runtime guards.
   */
  readonly [TopLevelMustBeObjectErrorTypeId] = TopLevelMustBeObjectErrorTypeId;

  /**
   * Returns `true` when the value is a `TopLevelMustBeObjectError`.
   */
  static is(u: unknown): u is TopLevelMustBeObjectError {
    return Predicate.hasProperty(u, TopLevelMustBeObjectErrorTypeId);
  }

  /* v8 ignore start */
  override get message() {
    return "Top level schema must be an object";
  }
  /* v8 ignore stop */
}

const TopLevelMustBeObjectOrUnionErrorTypeId =
  "~@confect/core/SchemaToValidator/TopLevelMustBeObjectOrUnionError";

/**
 * @internal
 */
export class TopLevelMustBeObjectOrUnionError extends Schema.TaggedError<TopLevelMustBeObjectOrUnionError>()(
  "TopLevelMustBeObjectOrUnionError",
  {},
) {
  /**
   * Marks this value as a non-object, non-union top-level schema error for
   * runtime guards.
   */
  readonly [TopLevelMustBeObjectOrUnionErrorTypeId] =
    TopLevelMustBeObjectOrUnionErrorTypeId;

  /**
   * Returns `true` when the value is a `TopLevelMustBeObjectOrUnionError`.
   */
  static is(u: unknown): u is TopLevelMustBeObjectOrUnionError {
    return Predicate.hasProperty(u, TopLevelMustBeObjectOrUnionErrorTypeId);
  }

  /* v8 ignore start */
  override get message() {
    return "Top level schema must be an object or a union";
  }
  /* v8 ignore stop */
}

const UnsupportedPropertySignatureKeyTypeErrorTypeId =
  "~@confect/core/SchemaToValidator/UnsupportedPropertySignatureKeyTypeError";

/**
 * @internal
 */
export class UnsupportedPropertySignatureKeyTypeError extends Schema.TaggedError<UnsupportedPropertySignatureKeyTypeError>()(
  "UnsupportedPropertySignatureKeyTypeError",
  {
    propertyKey: Schema.declare<number | symbol>(
      (input): input is number | symbol =>
        typeof input === "number" || typeof input === "symbol",
    ),
  },
) {
  /**
   * Marks this value as an unsupported property key error for runtime guards.
   */
  readonly [UnsupportedPropertySignatureKeyTypeErrorTypeId] =
    UnsupportedPropertySignatureKeyTypeErrorTypeId;

  /**
   * Returns `true` when the value is an
   * `UnsupportedPropertySignatureKeyTypeError`.
   */
  static is(u: unknown): u is UnsupportedPropertySignatureKeyTypeError {
    return Predicate.hasProperty(
      u,
      UnsupportedPropertySignatureKeyTypeErrorTypeId,
    );
  }

  /* v8 ignore start */
  override get message() {
    return `Unsupported property signature '${this.propertyKey.toString()}'. Property is of type '${typeof this.propertyKey}' but only 'string' properties are supported.`;
  }
  /* v8 ignore stop */
}

const EmptyTupleIsNotSupportedErrorTypeId =
  "~@confect/core/SchemaToValidator/EmptyTupleIsNotSupportedError";

/**
 * @internal
 */
export class EmptyTupleIsNotSupportedError extends Schema.TaggedError<EmptyTupleIsNotSupportedError>()(
  "EmptyTupleIsNotSupportedError",
  {},
) {
  /**
   * Marks this value as an empty tuple error for runtime guards.
   */
  readonly [EmptyTupleIsNotSupportedErrorTypeId] =
    EmptyTupleIsNotSupportedErrorTypeId;

  /**
   * Returns `true` when the value is an `EmptyTupleIsNotSupportedError`.
   */
  static is(u: unknown): u is EmptyTupleIsNotSupportedError {
    return Predicate.hasProperty(u, EmptyTupleIsNotSupportedErrorTypeId);
  }

  /* v8 ignore start */
  override get message() {
    return "Tuple must have at least one element";
  }
  /* v8 ignore stop */
}

const EmptyUnionIsNotSupportedErrorTypeId =
  "~@confect/core/SchemaToValidator/EmptyUnionIsNotSupportedError";

/**
 * @internal
 */
export class EmptyUnionIsNotSupportedError extends Schema.TaggedError<EmptyUnionIsNotSupportedError>()(
  "EmptyUnionIsNotSupportedError",
  {},
) {
  /**
   * Marks this value as an empty union error for runtime guards.
   */
  readonly [EmptyUnionIsNotSupportedErrorTypeId] =
    EmptyUnionIsNotSupportedErrorTypeId;

  /**
   * Returns `true` when the value is an `EmptyUnionIsNotSupportedError`.
   */
  static is(u: unknown): u is EmptyUnionIsNotSupportedError {
    return Predicate.hasProperty(u, EmptyUnionIsNotSupportedErrorTypeId);
  }

  /* v8 ignore start */
  override get message() {
    return "Union must have at least one member that compiles to a validator";
  }
  /* v8 ignore stop */
}

const UnsupportedSchemaTypeErrorTypeId =
  "~@confect/core/SchemaToValidator/UnsupportedSchemaTypeError";

/**
 * @internal
 */
export class UnsupportedSchemaTypeError extends Schema.TaggedError<UnsupportedSchemaTypeError>()(
  "UnsupportedSchemaTypeError",
  {
    schemaType: Schema.Literals([
      "Declaration",
      "Null",
      "Undefined",
      "Void",
      "Never",
      "Unknown",
      "Any",
      "String",
      "Number",
      "Boolean",
      "BigInt",
      "Symbol",
      "Literal",
      "UniqueSymbol",
      "ObjectKeyword",
      "Enum",
      "TemplateLiteral",
      "Arrays",
      "Objects",
      "Union",
      "Suspend",
    ]),
  },
) {
  /**
   * Marks this value as an unsupported schema type error for runtime guards.
   */
  readonly [UnsupportedSchemaTypeErrorTypeId] =
    UnsupportedSchemaTypeErrorTypeId;

  /**
   * Returns `true` when the value is an `UnsupportedSchemaTypeError`.
   */
  static is(u: unknown): u is UnsupportedSchemaTypeError {
    return Predicate.hasProperty(u, UnsupportedSchemaTypeErrorTypeId);
  }

  /* v8 ignore start */
  override get message() {
    return `Unsupported schema type '${this.schemaType}'`;
  }
  /* v8 ignore stop */
}

const IndexSignaturesAreNotSupportedErrorTypeId =
  "~@confect/core/SchemaToValidator/IndexSignaturesAreNotSupportedError";

/**
 * @internal
 */
export class IndexSignaturesAreNotSupportedError extends Schema.TaggedError<IndexSignaturesAreNotSupportedError>()(
  "IndexSignaturesAreNotSupportedError",
  {},
) {
  /**
   * Marks this value as an unsupported index signature error for runtime
   * guards.
   */
  readonly [IndexSignaturesAreNotSupportedErrorTypeId] =
    IndexSignaturesAreNotSupportedErrorTypeId;

  /**
   * Returns `true` when the value is an `IndexSignaturesAreNotSupportedError`.
   */
  static is(u: unknown): u is IndexSignaturesAreNotSupportedError {
    return Predicate.hasProperty(u, IndexSignaturesAreNotSupportedErrorTypeId);
  }

  /* v8 ignore start */
  override get message() {
    return "Index signatures are not supported";
  }
  /* v8 ignore stop */
}

const MixedIndexAndPropertySignaturesAreNotSupportedErrorTypeId =
  "~@confect/core/SchemaToValidator/MixedIndexAndPropertySignaturesAreNotSupportedError";

/**
 * @internal
 */
export class MixedIndexAndPropertySignaturesAreNotSupportedError extends Schema.TaggedError<MixedIndexAndPropertySignaturesAreNotSupportedError>()(
  "MixedIndexAndPropertySignaturesAreNotSupportedError",
  {},
) {
  /**
   * Marks this value as a mixed index and property signature error for runtime
   * guards.
   */
  readonly [MixedIndexAndPropertySignaturesAreNotSupportedErrorTypeId] =
    MixedIndexAndPropertySignaturesAreNotSupportedErrorTypeId;

  /**
   * Returns `true` when the value is a
   * `MixedIndexAndPropertySignaturesAreNotSupportedError`.
   */
  static is(
    u: unknown,
  ): u is MixedIndexAndPropertySignaturesAreNotSupportedError {
    return Predicate.hasProperty(
      u,
      MixedIndexAndPropertySignaturesAreNotSupportedErrorTypeId,
    );
  }

  /* v8 ignore start */
  override get message() {
    return "Mixed index and property signatures are not supported";
  }
  /* v8 ignore stop */
}

const OptionalTupleElementsAreNotSupportedErrorTypeId =
  "~@confect/core/SchemaToValidator/OptionalTupleElementsAreNotSupportedError";

/**
 * @internal
 */
export class OptionalTupleElementsAreNotSupportedError extends Schema.TaggedError<OptionalTupleElementsAreNotSupportedError>()(
  "OptionalTupleElementsAreNotSupportedError",
  {},
) {
  /**
   * Marks this value as an optional tuple element error for runtime guards.
   */
  readonly [OptionalTupleElementsAreNotSupportedErrorTypeId] =
    OptionalTupleElementsAreNotSupportedErrorTypeId;

  /**
   * Returns `true` when the value is an
   * `OptionalTupleElementsAreNotSupportedError`.
   */
  static is(u: unknown): u is OptionalTupleElementsAreNotSupportedError {
    return Predicate.hasProperty(
      u,
      OptionalTupleElementsAreNotSupportedErrorTypeId,
    );
  }

  /* v8 ignore start */
  override get message() {
    return "Optional tuple elements are not supported";
  }
  /* v8 ignore stop */
}
