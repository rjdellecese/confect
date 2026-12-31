import { expect, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/**
 * An error class with a runtime marker: it is built by `make` and recognized by
 * `is`.
 */
export interface MarkedErrorClass<Fields> extends Schema.Codec<any, any> {
  readonly make: (fields: Fields) => object;
  readonly is: (u: unknown) => boolean;
}

/**
 * Evaluates a module again, as a duplicated package or another realm would.
 */
export const reimport = <Module>(load: () => Promise<Module>) =>
  Effect.promise(() => {
    vi.resetModules();
    return load();
  });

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
    expect(copy).not.toBe(original);
    expect(foreign).not.toBeInstanceOf(original);
    expect(error).toHaveProperty([typeId], typeId);
    expect(original.is(error)).toBe(true);
    expect(original.is(foreign)).toBe(true);
    expect(original.is(wire)).toBe(false);

    const encoded: unknown = yield* Schema.encodeEffect(original)(error);
    expect(encoded).toStrictEqual(wire);

    const decoded: unknown = yield* Schema.decodeEffect(original)(wire);
    expect(decoded).toBeInstanceOf(original);
    expect(original.is(decoded)).toBe(true);
  });
