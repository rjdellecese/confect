import { Source } from "@confect/compiler";
import { expect, expectTypeOf, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

it("keeps optional entry points tied to their literals and file names", () => {
  expectTypeOf<Source.Origin["role"]>().toEqualTypeOf<Source.Role>();
  expectTypeOf<typeof Source.Entry.Type.role>().toEqualTypeOf<Source.Special>();
  expectTypeOf<"dependencies.invalid">().not.toExtend<Source.Role>();
  expectTypeOf<"spec">().not.toExtend<Source.Special>();
  type Http = Extract<typeof Source.Entry.Type, { role: "http" }>;
  expectTypeOf<"confect/auth.ts">().not.toExtend<Http["path"]>();
  expect(
    Schema.is(Source.Entry)({
      role: "http",
      file: "/app/confect/http.ts",
      path: "confect/auth.ts",
      exportName: "default",
    }),
  ).toBe(false);
});

it("restricts inspection to default exports of specs and tables", () => {
  expectTypeOf<typeof Source.Impl.Type>().not.toExtend<Source.Inspectable>();
  expectTypeOf<typeof Source.Config.Type>().not.toExtend<Source.Inspectable>();
  expectTypeOf<typeof Source.Entry.Type>().not.toExtend<Source.Inspectable>();
  expectTypeOf<"confect/a.impl.ts">().not.toExtend<
    typeof Source.Spec.Type.path
  >();
  expectTypeOf<"/app/confect/a.spec.ts">().not.toExtend<
    typeof Source.Table.Type.file
  >();
  const origin = {
    role: "spec",
    file: String.raw`C:\app\confect\billing\list.spec.ts`,
    path: "confect/billing/list.spec.ts",
    exportName: "default",
  };
  const accepts = Schema.is(Source.Inspectable);
  expect(accepts(origin)).toBe(true);
  expect(accepts({ ...origin, path: "../confect/billing/list.spec.ts" })).toBe(
    true,
  );
  expect(accepts({ ...origin, path: "confect/billing/other.spec.ts" })).toBe(
    false,
  );
  expect(accepts({ ...origin, file: "confect/billing/list.spec.ts" })).toBe(
    false,
  );
  expect(accepts({ ...origin, role: "table" })).toBe(false);
  expect(accepts({ ...origin, exportName: "list" })).toBe(false);
  expect(
    accepts({ ...origin, file: "/app/confect/billing/list.impl.ts" }),
  ).toBe(false);
});
