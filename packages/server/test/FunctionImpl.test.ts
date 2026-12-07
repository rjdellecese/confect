import * as RecordEffect from "effect/Record";
import { FunctionSpec, GroupSpec } from "@confect/core";
import { Registry } from "@confect/server";
import type { RegistryItems } from "@confect/server";
import { FunctionImpl, GroupImpl } from "@confect/server";
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as RuntimeMarker from "./RuntimeMarker";

const fnSpec = <const Name extends string>(name: Name) =>
  FunctionSpec.publicQuery({
    name,
    returns: () => Schema.Null,
  });

const handler = () => Effect.succeed(null);

/**
 * Build a layer against a fresh, isolated `Registry` (mirroring how
 * `RegisteredFunctions.buildForGroup` and the CLI's `validateImpl` build a
 * group's impl layer) and return the resulting `RegistryItems` tree.
 */
const collectRegistry = Effect.fnUntraced(function* <RIn>(
  layer: Layer.Layer<RIn, never, never>,
): Effect.fn.Return<RegistryItems.RegistryItems> {
  const ref = yield* Ref.make<RegistryItems.RegistryItems>({});
  yield* Layer.build(layer).pipe(
    Effect.scoped,
    Effect.provideService(Registry.Registry, ref),
  );
  return yield* Ref.get(ref);
});

describe("FunctionImpl.make", () => {
  it.effect(
    "registers each function under a flat, single-segment name key",
    () =>
      Effect.gen(function* () {
        const notes = GroupSpec.make()
          .addFunction(fnSpec("insert"))
          .addFunction(fnSpec("list"));

        const layers = Layer.mergeAll(
          FunctionImpl.make(notes, "insert", handler),
          FunctionImpl.make(notes, "list", handler),
        );

        const registry = yield* collectRegistry(layers);

        // No project-wide dot-path nesting: functions live at the top level
        // of their group's isolated registry, keyed by their own name.
        expect(RecordEffect.keys<string, unknown>(registry).sort()).toEqual([
          "insert",
          "list",
        ]);
        expect(registry.insert).toBeDefined();
        expect(registry.list).toBeDefined();
      }),
  );

  it.effect(
    "registers a group's function without any api or assembled-spec context",
    () =>
      Effect.gen(function* () {
        // Registration consults neither `api` nor the assembled spec tree—only the group's own spec and the function name—so independent
        // groups each register their own function flatly.
        const parent = GroupSpec.make().addFunction(fnSpec("parentFn"));
        const child = GroupSpec.make().addFunction(fnSpec("childFn"));

        const parentRegistry = yield* collectRegistry(
          FunctionImpl.make(parent, "parentFn", handler),
        );
        const childRegistry = yield* collectRegistry(
          FunctionImpl.make(child, "childFn", handler),
        );

        expect(RecordEffect.keys<string, unknown>(parentRegistry)).toEqual([
          "parentFn",
        ]);
        expect(RecordEffect.keys<string, unknown>(childRegistry)).toEqual([
          "childFn",
        ]);
      }),
  );

  it.effect(
    "dies with an UnknownFunctionError when the group spec lacks the function",
    () =>
      Effect.gen(function* () {
        const notes = GroupSpec.make()
          .addFunction(fnSpec("insert"))
          .addFunction(fnSpec("listAll"));

        const exit = yield* collectRegistry(
          // @ts-expect-error The group spec does not declare `list`.
          FunctionImpl.make(notes, "list", handler),
        ).pipe(Effect.exit);

        expect(exit).toEqual(
          Exit.die(
            FunctionImpl.UnknownFunctionError.make({
              functionName: "list",
              specFunctionNames: ["insert", "listAll"],
            }),
          ),
        );
      }),
  );

  it.effect(
    "recognizes UnknownFunctionError by its runtime marker across module copies",
    () =>
      Effect.gen(function* () {
        const copy = yield* RuntimeMarker.reimport(
          () => import("@confect/server/FunctionImpl"),
        );
        yield* RuntimeMarker.verify({
          original: FunctionImpl.UnknownFunctionError,
          copy: copy.UnknownFunctionError,
          typeId: "~@confect/server/FunctionImpl/UnknownFunctionError",
          fields: { functionName: "list", specFunctionNames: ["listAll"] },
          wire: {
            _tag: "UnknownFunctionError",
            functionName: "list",
            specFunctionNames: ["listAll"],
          },
        });
      }),
  );
});

describe("GroupImpl.finalize", () => {
  it.effect(
    "snapshots the names of every function registered into the group",
    () =>
      Effect.gen(function* () {
        const notes = GroupSpec.make()
          .addFunction(fnSpec("insert"))
          .addFunction(fnSpec("list"));

        const groupLayer = GroupImpl.make(notes).pipe(
          Layer.provide(FunctionImpl.make(notes, "insert", handler)),
          Layer.provide(FunctionImpl.make(notes, "list", handler)),
          GroupImpl.finalize,
        );

        const registeredFunctionNames = yield* Effect.gen(function* () {
          const ref = yield* Ref.make<RegistryItems.RegistryItems>({});
          const context = yield* Layer.build(groupLayer).pipe(
            Effect.provideService(Registry.Registry, ref),
          );
          return Context.get(
            context,
            GroupImpl.GroupImpl({ finalizationStatus: "Finalized" }),
          ).registeredFunctionNames;
        }).pipe(Effect.scoped);

        expect([...registeredFunctionNames].sort()).toEqual(["insert", "list"]);
      }),
  );
});
