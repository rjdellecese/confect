import { expectTypeOf } from "expect-type";
import { Test } from "effect/testing";
import type { Brand } from "effect";
import type { ReadonlyRecord } from "effect/Record";
import type { GenericId } from "@confect/core/GenericId";

import type {
  DeepMutable,
  IsAny,
  IsOptional,
  IsRecord,
  IsRecursive,
  IsUnion,
  IsValueLiteral,
  UnionToTuple,
  OmitKey,
} from "@confect/core/Types";
export default Test.root("Types")(function* () {
  yield* Test.suite("OmitKey")(function* () {
    yield* Test.fn("preserves readonly and optional fields")(() => {
      expectTypeOf<
        OmitKey<{ readonly kept?: number; removed: string }, "removed">
      >().toEqualTypeOf<{ readonly kept?: number }>();
      expectTypeOf<
        OmitKey<{ readonly kept: number; removed?: string }, "removed">
      >().toEqualTypeOf<{ readonly kept: number }>();
    });

    yield* Test.fn("retains named fields beside an index signature")(() => {
      type Remaining = OmitKey<
        // oxlint-disable-next-line quality/no-unsafe-dictionary-type -- OmitKey must retain an unknown-valued index signature when a known field is removed.
        { [key: string]: unknown; required: string; removed: number },
        "removed"
      >;
      expectTypeOf<Remaining["required"]>().toEqualTypeOf<string>();
      expectTypeOf<Remaining["removed"]>().toBeUnknown();
      expectTypeOf({}).not.toExtend<Remaining>();
    });
  });

  yield* Test.suite("IsOptional")(function* () {
    yield* Test.fn("a string index signature requires no particular key")(
      () => {
        expectTypeOf<
          IsOptional<Record<string, string>, string>
        >().toEqualTypeOf<true>();
      },
    );

    yield* Test.fn("{ foo?: any } = true")(() => {
      expectTypeOf<IsOptional<{ foo?: any }, "foo">>().toEqualTypeOf<true>();
    });

    yield* Test.fn("{ foo: any } = false")(() => {
      expectTypeOf<IsOptional<{ foo: any }, "foo">>().toEqualTypeOf<false>();
    });
  });

  yield* Test.suite("IsAny")(function* () {
    yield* Test.fn("any = true")(() => {
      expectTypeOf<IsAny<any>>().toEqualTypeOf<true>();
    });

    yield* Test.fn("string = false")(() => {
      expectTypeOf<IsAny<string>>().toEqualTypeOf<false>();
    });

    yield* Test.fn("never = false")(() => {
      expectTypeOf<IsAny<never>>().toEqualTypeOf<false>();
    });

    yield* Test.fn("unknown = false")(() => {
      expectTypeOf<IsAny<unknown>>().toEqualTypeOf<false>();
    });

    yield* Test.fn("{} = false")(() => {
      const empty = {};
      expectTypeOf<IsAny<typeof empty>>().toEqualTypeOf<false>();
    });
  });

  yield* Test.suite("IsUnion")(function* () {
    yield* Test.fn("string = false")(() => {
      expectTypeOf<IsUnion<string>>().toEqualTypeOf<false>();
    });

    yield* Test.fn("string | number = true")(() => {
      expectTypeOf<IsUnion<string | number>>().toEqualTypeOf<true>();
    });

    yield* Test.fn("string | number | boolean = true")(() => {
      expectTypeOf<IsUnion<string | number | boolean>>().toEqualTypeOf<true>();
    });

    yield* Test.fn("string | number[] | { foo: boolean } = true")(() => {
      expectTypeOf<
        IsUnion<string | Array<number> | { foo: boolean }>
      >().toEqualTypeOf<true>();
    });

    yield* Test.fn("any = false")(() => {
      expectTypeOf<IsUnion<any>>().toEqualTypeOf<false>();
    });

    yield* Test.fn("string | never = false")(() => {
      // oxlint-disable-next-line typescript/no-redundant-type-constituents -- Exercises TypeScript's union normalization.
      expectTypeOf<IsUnion<string | never>>().toEqualTypeOf<false>();
    });

    yield* Test.fn("never = never")(() => {
      expectTypeOf<IsUnion<never>>().toEqualTypeOf<never>();
    });
  });

  yield* Test.suite("DeepMutable")(function* () {
    yield* Test.suite("no-op on other types")(function* () {
      yield* Test.fn("any")(() => {
        expectTypeOf<DeepMutable<any>>().toEqualTypeOf<any>();
      });

      yield* Test.fn("never")(() => {
        expectTypeOf<DeepMutable<never>>().toEqualTypeOf<never>();
      });

      yield* Test.fn("unknown")(() => {
        expectTypeOf<DeepMutable<unknown>>().toEqualTypeOf<unknown>();
      });

      yield* Test.fn("{ readonly foo: readonly number[]; readonly bar: any  }")(
        () => {
          expectTypeOf<
            DeepMutable<{
              readonly foo: ReadonlyArray<number>;
              readonly bar: any;
            }>
          >().toEqualTypeOf<{ foo: Array<number>; bar: any }>();
        },
      );
    });

    yield* Test.fn("ReadonlyMap")(() => {
      expectTypeOf<DeepMutable<ReadonlyMap<string, number>>>().toEqualTypeOf<
        Map<string, number>
      >();
    });

    yield* Test.fn("ReadonlySet")(() => {
      expectTypeOf<DeepMutable<ReadonlySet<number>>>().toEqualTypeOf<
        Set<number>
      >();
    });

    yield* Test.fn("ReadonlyArray")(() => {
      expectTypeOf<DeepMutable<ReadonlyArray<number>>>().toEqualTypeOf<
        Array<number>
      >();
    });

    yield* Test.fn("ReadonlyRecord")(() => {
      expectTypeOf<DeepMutable<ReadonlyRecord<string, number>>>().toEqualTypeOf<
        Record<string, number>
      >();
    });

    yield* Test.fn("readonly object")(() => {
      expectTypeOf<DeepMutable<{ readonly foo: number }>>().toEqualTypeOf<{
        foo: number;
      }>();
    });

    yield* Test.fn("deep readonly object")(() => {
      expectTypeOf<
        DeepMutable<{ readonly foo: { readonly bar: ReadonlyArray<number> } }>
      >().toEqualTypeOf<{
        foo: { bar: Array<number> };
      }>();
    });

    yield* Test.fn("optional property strips explicit `| undefined`")(() => {
      expectTypeOf<
        DeepMutable<{ readonly foo?: number | undefined }>
      >().toEqualTypeOf<{ foo?: number }>();
    });

    yield* Test.fn("nested optional property strips explicit `| undefined`")(
      () => {
        expectTypeOf<
          DeepMutable<{ readonly foo: { readonly bar?: number | undefined } }>
        >().toEqualTypeOf<{ foo: { bar?: number } }>();
      },
    );

    yield* Test.fn("required property keeps `| undefined`")(() => {
      expectTypeOf<
        DeepMutable<{ readonly foo: number | undefined }>
      >().toEqualTypeOf<{ foo: number | undefined }>();
    });

    yield* Test.fn("preserves branded primitives")(() => {
      type BrandedString = string & Brand.Brand<"String">;
      type BrandedNumber = number & Brand.Brand<"Number">;
      expectTypeOf<DeepMutable<BrandedString>>().toEqualTypeOf<BrandedString>();
      expectTypeOf<DeepMutable<BrandedNumber>>().toEqualTypeOf<BrandedNumber>();
    });

    yield* Test.fn("ArrayBuffer")(() => {
      expectTypeOf<DeepMutable<ArrayBuffer>>().toEqualTypeOf<ArrayBuffer>();
    });
  });

  yield* Test.suite("IsValueLiteral")(function* () {
    yield* Test.fn("string literal")(() => {
      expectTypeOf<IsValueLiteral<"foo">>().toEqualTypeOf<true>();
    });

    yield* Test.fn("string")(() => {
      expectTypeOf<IsValueLiteral<string>>().toEqualTypeOf<false>();
    });

    yield* Test.fn("number literal")(() => {
      expectTypeOf<IsValueLiteral<1>>().toEqualTypeOf<true>();
    });

    yield* Test.fn("number")(() => {
      expectTypeOf<IsValueLiteral<number>>().toEqualTypeOf<false>();
    });

    yield* Test.fn("boolean literal")(() => {
      expectTypeOf<IsValueLiteral<true>>().toEqualTypeOf<true>();
    });

    yield* Test.fn("boolean")(() => {
      expectTypeOf<IsValueLiteral<boolean>>().toEqualTypeOf<false>();
    });

    yield* Test.fn("bigint literal")(() => {
      expectTypeOf<IsValueLiteral<1n>>().toEqualTypeOf<true>();
    });

    yield* Test.fn("bigint")(() => {
      expectTypeOf<IsValueLiteral<bigint>>().toEqualTypeOf<false>();
    });
  });

  yield* Test.suite("IsRecord")(function* () {
    yield* Test.fn(
      "recognizes string index signatures regardless of their value type",
    )(() => {
      expectTypeOf<IsRecord<Record<string, number>>>().toEqualTypeOf<true>();
      expectTypeOf<IsRecord<Record<string, string>>>().toEqualTypeOf<true>();
      expectTypeOf<IsRecord<Record<string, boolean>>>().toEqualTypeOf<true>();
      // oxlint-disable-next-line quality/no-unsafe-dictionary-type -- IsRecord classifies dictionary shapes independently of their any-valued entries.
      expectTypeOf<IsRecord<Record<string, any>>>().toEqualTypeOf<true>();
      // oxlint-disable-next-line quality/no-unsafe-dictionary-type -- An unknown-valued string dictionary is itself an input case for IsRecord.
      expectTypeOf<IsRecord<Record<string, unknown>>>().toEqualTypeOf<true>();
      expectTypeOf<IsRecord<Record<string, never>>>().toEqualTypeOf<true>();
      expectTypeOf<
        IsRecord<Record<string, { foo: string }>>
      >().toEqualTypeOf<true>();
      expectTypeOf<
        IsRecord<Record<string, string | number>>
      >().toEqualTypeOf<true>();
      expectTypeOf<
        IsRecord<ReadonlyRecord<string, number>>
      >().toEqualTypeOf<true>();
    });

    yield* Test.fn(
      "rejects fixed, optional, nested, and indexed shapes with named fields",
    )(() => {
      expectTypeOf<IsRecord<{ foo: string }>>().toEqualTypeOf<false>();
      expectTypeOf<
        IsRecord<{ foo: string; bar: number }>
      >().toEqualTypeOf<false>();
      expectTypeOf<IsRecord<{ readonly foo: string }>>().toEqualTypeOf<false>();
      expectTypeOf<IsRecord<{ foo?: string }>>().toEqualTypeOf<false>();
      expectTypeOf<
        IsRecord<{ foo: string; bar?: number }>
      >().toEqualTypeOf<false>();
      expectTypeOf<
        IsRecord<{ [key: string]: string; foo: string }>
      >().toEqualTypeOf<false>();
      expectTypeOf<IsRecord<{ foo: { bar: string } }>>().toEqualTypeOf<false>();
    });

    yield* Test.fn(
      "rejects scalars, top and bottom types, and non-record objects",
    )(() => {
      expectTypeOf<IsRecord<string>>().toEqualTypeOf<false>();
      expectTypeOf<IsRecord<number>>().toEqualTypeOf<false>();
      expectTypeOf<IsRecord<boolean>>().toEqualTypeOf<false>();
      expectTypeOf<IsRecord<null>>().toEqualTypeOf<false>();
      expectTypeOf<IsRecord<undefined>>().toEqualTypeOf<false>();
      expectTypeOf<IsRecord<any>>().toEqualTypeOf<false>();
      expectTypeOf<IsRecord<unknown>>().toEqualTypeOf<false>();
      expectTypeOf<IsRecord<never>>().toEqualTypeOf<false>();
      expectTypeOf<IsRecord<Array<string>>>().toEqualTypeOf<false>();
      expectTypeOf<IsRecord<Array<number>>>().toEqualTypeOf<false>();
      expectTypeOf<IsRecord<Map<string, number>>>().toEqualTypeOf<false>();
      expectTypeOf<IsRecord<Set<string>>>().toEqualTypeOf<false>();
      expectTypeOf<IsRecord<() => void>>().toEqualTypeOf<false>();
    });

    yield* Test.suite("edge cases")(function* () {
      yield* Test.fn("empty object {}")(() => {
        const empty = {};
        expectTypeOf<IsRecord<typeof empty>>().toEqualTypeOf<false>();
      });

      yield* Test.fn("Record<string, string> & { extraProp: number }")(() => {
        type IntersectedRecord = Record<string, string> & { extraProp: number };
        expectTypeOf<IsRecord<IntersectedRecord>>().toEqualTypeOf<false>();
      });

      yield* Test.fn("union of Records")(() => {
        type UnionRecord = Record<string, string> | Record<string, number>;
        expectTypeOf<IsRecord<UnionRecord>>().toEqualTypeOf<false>();
      });

      yield* Test.fn("Record with non-string keys should be false")(() => {
        expectTypeOf<IsRecord<Record<number, string>>>().toEqualTypeOf<false>();
      });
    });
  });

  yield* Test.suite("IsRecursive")(function* () {
    yield* Test.suite("recursive types")(function* () {
      yield* Test.fn("augmented primitive types")(() => {
        type Recursive = { next: Recursive };
        expectTypeOf<
          IsRecursive<string & { child: Recursive }>
        >().toEqualTypeOf<true>();
        expectTypeOf<
          IsRecursive<number & { child: Recursive }>
        >().toEqualTypeOf<true>();
        expectTypeOf<
          IsRecursive<boolean & { child: Recursive }>
        >().toEqualTypeOf<true>();
      });

      yield* Test.fn("readonly arrays and their additional properties")(() => {
        type Recursive = ReadonlyArray<Recursive>;
        expectTypeOf<IsRecursive<Recursive>>().toEqualTypeOf<true>();
        expectTypeOf<
          IsRecursive<ReadonlyArray<string> & { child: Recursive }>
        >().toEqualTypeOf<true>();
      });

      yield* Test.fn("union")(() => {
        type RecursiveUnion = number | { next: RecursiveUnion };
        expectTypeOf<IsRecursive<RecursiveUnion>>().toEqualTypeOf<true>();
      });

      yield* Test.fn("array union")(() => {
        type RecursiveArrayUnion = number | Array<RecursiveArrayUnion>;
        expectTypeOf<IsRecursive<RecursiveArrayUnion>>().toEqualTypeOf<true>();
      });

      yield* Test.fn("map")(() => {
        type RecursiveMap = Map<string, RecursiveMap>;
        expectTypeOf<IsRecursive<RecursiveMap>>().toEqualTypeOf<true>();
      });

      yield* Test.fn("set")(() => {
        type RecursiveSet = Set<number | RecursiveSet>;
        expectTypeOf<IsRecursive<RecursiveSet>>().toEqualTypeOf<true>();
      });

      yield* Test.fn("JSON value type")(() => {
        type JSONValue =
          | string
          | number
          | boolean
          | null
          | Array<JSONValue>
          | { [key: string]: JSONValue };
        expectTypeOf<IsRecursive<JSONValue>>().toEqualTypeOf<true>();
      });

      yield* Test.fn("nested union array type")(() => {
        type NestedUnionArray =
          | number
          | string
          | Array<NestedUnionArray>
          | { data: NestedUnionArray };
        expectTypeOf<IsRecursive<NestedUnionArray>>().toEqualTypeOf<true>();
      });

      yield* Test.fn("mutually recursive types")(() => {
        type TreeNode = {
          children: TreeChildren;
        };
        type TreeChildren = Array<TreeNode>;
        expectTypeOf<IsRecursive<TreeNode>>().toEqualTypeOf<true>();
      });

      yield* Test.fn("deeply nested recursive type")(() => {
        type DeepNest = {
          a: {
            b: {
              c: DeepNest;
            };
          };
        };
        expectTypeOf<IsRecursive<DeepNest>>().toEqualTypeOf<true>();
      });

      yield* Test.fn("recursive tuple type")(() => {
        type RecursiveTuple = [string, RecursiveTuple?];
        expectTypeOf<IsRecursive<RecursiveTuple>>().toEqualTypeOf<true>();
      });

      yield* Test.fn("recursive with unknown")(() => {
        // oxlint-disable-next-line typescript/no-redundant-type-constituents -- Exercises TypeScript's intersection normalization.
        type RecursiveWithUnknown = unknown & { next: RecursiveWithUnknown };
        expectTypeOf<IsRecursive<RecursiveWithUnknown>>().toEqualTypeOf<true>();
      });

      yield* Test.fn("recursive with never")(() => {
        // oxlint-disable-next-line typescript/no-redundant-type-constituents -- Exercises TypeScript's union normalization.
        type RecursiveWithNever = never | { next: RecursiveWithNever };
        expectTypeOf<IsRecursive<RecursiveWithNever>>().toEqualTypeOf<true>();
      });

      yield* Test.fn("indirect recursion through multiple types")(() => {
        type A = { b: B };
        type B = { c: C };
        type C = { a: A };
        expectTypeOf<IsRecursive<A>>().toEqualTypeOf<true>();
      });

      yield* Test.fn("recursive mapped type")(() => {
        type Recursive<T> = {
          [K in keyof T]: T[K] | Recursive<T>;
        };
        type Test = Recursive<{ a: string; b: number }>;
        expectTypeOf<IsRecursive<Test>>().toEqualTypeOf<true>();
      });
    });

    yield* Test.suite("non-recursive types")(function* () {
      yield* Test.fn("shared sibling subtrees")(() => {
        type Child = { value: string };
        expectTypeOf<
          IsRecursive<{ left: Child; right: Child }>
        >().toEqualTypeOf<false>();
      });

      yield* Test.fn("branded values and bytes remain leaves")(() => {
        type Recursive = { next: Recursive };
        expectTypeOf<
          IsRecursive<{ child: Recursive } & Brand.Brand<"leaf">>
        >().toEqualTypeOf<false>();
        expectTypeOf<
          IsRecursive<ArrayBuffer & { child: Recursive }>
        >().toEqualTypeOf<false>();
        expectTypeOf<
          IsRecursive<GenericId<"users"> & { child: Recursive }>
        >().toEqualTypeOf<false>();
      });

      yield* Test.fn("mutable arrays only traverse their elements")(() => {
        type Recursive = { next: Recursive };
        expectTypeOf<
          IsRecursive<Array<string> & { child: Recursive }>
        >().toEqualTypeOf<false>();
      });

      yield* Test.fn("nested arrays with any")(() => {
        expectTypeOf<IsRecursive<Array<Array<any>>>>().toEqualTypeOf<false>();
      });

      yield* Test.fn("nested struct assignable to its parent")(() => {
        type Sidebar = {
          badge: string;
          rows?: Array<{ badge: string }>;
        };
        expectTypeOf<IsRecursive<Sidebar>>().toEqualTypeOf<false>();
      });

      yield* Test.fn(
        "nested struct assignable to its parent in both directions",
      )(() => {
        type Filters = {
          status?: string;
          archived?: boolean;
          saved?: Array<{ status?: string }>;
        };
        expectTypeOf<IsRecursive<Filters>>().toEqualTypeOf<false>();
      });

      yield* Test.fn("simple union")(() => {
        type SimpleUnion = number | string;
        expectTypeOf<IsRecursive<SimpleUnion>>().toEqualTypeOf<false>();
      });

      yield* Test.fn("array union")(() => {
        type ArrayUnion = number | Array<string>;
        expectTypeOf<IsRecursive<ArrayUnion>>().toEqualTypeOf<false>();
      });

      yield* Test.fn("primitive")(() => {
        expectTypeOf<IsRecursive<number>>().toEqualTypeOf<false>();
      });

      yield* Test.fn("ArrayBuffer")(() => {
        expectTypeOf<IsRecursive<ArrayBuffer>>().toEqualTypeOf<false>();
      });

      yield* Test.fn("branded string")(() => {
        type BrandedString = string & Brand.Brand<"BrandedString">;
        expectTypeOf<IsRecursive<BrandedString>>().toEqualTypeOf<false>();
      });

      yield* Test.fn("GenericId")(() => {
        expectTypeOf<IsRecursive<GenericId<"users">>>().toEqualTypeOf<false>();
      });

      yield* Test.fn("empty object")(() => {
        const empty = {};
        expectTypeOf<IsRecursive<typeof empty>>().toEqualTypeOf<false>();
      });

      yield* Test.fn("empty array")(() => {
        type EmptyArray = [];
        expectTypeOf<IsRecursive<EmptyArray>>().toEqualTypeOf<false>();
      });

      yield* Test.fn("any")(() => {
        expectTypeOf<IsRecursive<any>>().toEqualTypeOf<false>();
      });

      yield* Test.fn("recursive with any")(() => {
        // oxlint-disable-next-line typescript/no-redundant-type-constituents -- Exercises TypeScript's union normalization.
        type RecursiveWithAny = any | { next: RecursiveWithAny };
        expectTypeOf<IsRecursive<RecursiveWithAny>>().toEqualTypeOf<false>();
      });

      yield* Test.fn("unknown")(() => {
        expectTypeOf<IsRecursive<unknown>>().toEqualTypeOf<false>();
      });

      yield* Test.fn("never")(() => {
        expectTypeOf<IsRecursive<never>>().toEqualTypeOf<false>();
      });

      yield* Test.fn("map")(() => {
        expectTypeOf<IsRecursive<Map<string, number>>>().toEqualTypeOf<false>();
      });

      yield* Test.fn("set")(() => {
        expectTypeOf<IsRecursive<Set<number>>>().toEqualTypeOf<false>();
      });

      yield* Test.fn("complex object")(() => {
        type Complex = {
          a: string;
          b: Array<number>;
          c: { d: boolean };
          e: readonly [string, number];
          f: Map<string, Set<number>>;
        };
        expectTypeOf<IsRecursive<Complex>>().toEqualTypeOf<false>();
      });

      yield* Test.fn("type with generic parameter")(() => {
        type Generic<T> = {
          value: T;
          wrapped: { inner: T };
        };
        expectTypeOf<IsRecursive<Generic<string>>>().toEqualTypeOf<false>();
      });
    });
  });

  yield* Test.suite("UnionToTuple")(function* () {
    yield* Test.fn("never")(() => {
      expectTypeOf<UnionToTuple<never>>().toEqualTypeOf<[]>();
    });

    yield* Test.fn("string | number")(() => {
      expectTypeOf<UnionToTuple<string | number>>().toEqualTypeOf<
        [string, number]
      >();
    });

    yield* Test.fn("boolean")(() => {
      expectTypeOf<UnionToTuple<boolean>>().toEqualTypeOf<[false, true]>();
    });

    yield* Test.fn("string | [number, boolean]")(() => {
      expectTypeOf<UnionToTuple<string | [number, boolean]>>().toEqualTypeOf<
        [string, [number, boolean]]
      >();
    });
  });
});
