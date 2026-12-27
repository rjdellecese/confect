import { Source } from "@confect/compiler";
import { expect, expectTypeOf, it, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

layer(Path.layer)("Source.fromFile", (test) => {
  test.effect(
    "derives a matched source and sibling outside the package root",
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const groupSpec = yield* Effect.fromResult(
          Source.fromFile(
            path,
            "/workspace/app",
            "spec",
            "/workspace/confect/jobs.spec.ts",
          ),
        );
        expectTypeOf(groupSpec).toEqualTypeOf<typeof Source.Spec.Type>();
        expect(groupSpec).toEqual({
          role: "spec",
          absoluteFilePath: "/workspace/confect/jobs.spec.ts",
          logicalModulePath: "../confect/jobs.spec.ts",
          exportName: "default",
        });
        const siblingFilePath = Source.siblingFilePath(groupSpec);
        expect(siblingFilePath).toBe("/workspace/confect/jobs.impl.ts");
        expect(
          Source.fromFile(path, "/workspace/app", "spec", siblingFilePath)._tag,
        ).toBe("Failure");
      }),
  );
});

it("keeps optional entry points tied to their literals and file names", () => {
  expectTypeOf<Source.Source["role"]>().toEqualTypeOf<Source.Role>();
  expectTypeOf<
    typeof Source.Entry.Type.role
  >().toEqualTypeOf<Source.OptionalRole>();
  expectTypeOf<"dependencies.invalid">().not.toExtend<Source.Role>();
  expectTypeOf<"spec">().not.toExtend<Source.OptionalRole>();
  expectTypeOf<"config">().not.toExtend<Source.OptionalRole>();
  const isOptionalRole = Schema.is(Source.OptionalRole);
  expect(isOptionalRole("dependencies.nodeAction")).toBe(true);
  expect(isOptionalRole("config")).toBe(false);
  expect(Schema.is(Source.Role)("config")).toBe(true);
  type HttpEntrySource = Extract<typeof Source.Entry.Type, { role: "http" }>;
  expectTypeOf<"confect/auth.ts">().not.toExtend<
    HttpEntrySource["logicalModulePath"]
  >();
  expect(
    Schema.is(Source.Entry)({
      role: "http",
      absoluteFilePath: "/app/confect/http.ts",
      logicalModulePath: "confect/auth.ts",
      exportName: "default",
    }),
  ).toBe(false);
});

it("restricts inspection to default exports of specs and tables", () => {
  expectTypeOf<typeof Source.Impl.Type>().not.toExtend<Source.Inspectable>();
  expectTypeOf<
    typeof Source.ApplicationDefinition.Type
  >().not.toExtend<Source.Inspectable>();
  expectTypeOf<typeof Source.Entry.Type>().not.toExtend<Source.Inspectable>();
  expectTypeOf<"confect/a.impl.ts">().not.toExtend<
    typeof Source.Spec.Type.logicalModulePath
  >();
  expectTypeOf<"/app/confect/a.spec.ts">().not.toExtend<
    typeof Source.Table.Type.absoluteFilePath
  >();
  const groupSpec = {
    role: "spec",
    absoluteFilePath: String.raw`C:\app\confect\billing\list.spec.ts`,
    logicalModulePath: "confect/billing/list.spec.ts",
    exportName: "default",
  };
  const isInspectableSource = Schema.is(Source.Inspectable);
  expect(isInspectableSource(groupSpec)).toBe(true);
  expect(
    isInspectableSource({
      ...groupSpec,
      logicalModulePath: "C:/app/confect/billing/list.spec.ts",
    }),
  ).toBe(false);
  expect(
    isInspectableSource({
      ...groupSpec,
      logicalModulePath: "../confect/billing/list.spec.ts",
    }),
  ).toBe(true);
  expect(
    isInspectableSource({
      ...groupSpec,
      logicalModulePath: "confect/billing/other.spec.ts",
    }),
  ).toBe(false);
  expect(
    isInspectableSource({
      ...groupSpec,
      absoluteFilePath: "confect/billing/list.spec.ts",
    }),
  ).toBe(false);
  expect(isInspectableSource({ ...groupSpec, role: "table" })).toBe(false);
  expect(isInspectableSource({ ...groupSpec, exportName: "list" })).toBe(false);
  expect(
    isInspectableSource({
      ...groupSpec,
      absoluteFilePath: "/app/confect/billing/list.impl.ts",
    }),
  ).toBe(false);
});
