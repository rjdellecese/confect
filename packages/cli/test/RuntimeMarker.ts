import assert from "node:assert/strict";
import { Assert } from "effect/testing";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

interface MarkedErrorClass<Fields> extends Schema.Codec<any, any> {
  new (...args: ReadonlyArray<never>): object;
  readonly make: (fields: Fields) => object;
  readonly is: (u: unknown) => boolean;
}

/**
 * Evaluates a module again, as a duplicated package or another realm would.
 */
export const reimport = <Module>(name: string) =>
  Effect.promise((): Promise<Module> => import(`../src/${name}.ts?copy`));

/**
 * Checks that an error class is recognized by its runtime marker across module
 * copies while its encoded form stays exactly `wire`.
 */
export const verify = <Fields>(options: {
  readonly original: MarkedErrorClass<Fields>;
  readonly copy: MarkedErrorClass<Fields>;
  readonly typeId: string;
  readonly fields: Fields;
  readonly wire: object;
}) =>
  Effect.gen(function* () {
    const { original, copy, typeId, fields, wire } = options;
    const error = original.make(fields);
    const foreign = copy.make(fields);
    Assert.notStrictEquals(copy, original);
    Assert.notInstanceOf(foreign, original);
    Assert.propertyEquals(error, typeId, typeId);
    Assert.strictEquals(original.is(error), true);
    Assert.strictEquals(original.is(foreign), true);
    Assert.strictEquals(original.is(wire), false);

    const encoded: unknown = yield* Schema.encodeEffect(original)(error);
    assert.deepStrictEqual(encoded, wire);

    const decoded: unknown = yield* Schema.decodeEffect(original)(wire);
    Assert.instanceOf(decoded, original);
    Assert.strictEquals(original.is(decoded), true);
  });
