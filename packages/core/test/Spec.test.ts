import { expectTypeOf } from "expect-type";
import * as assert from "node:assert/strict";
import { Assert, Test } from "effect/testing";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as FunctionSpec from "@confect/core/FunctionSpec";
import * as GroupSpec from "@confect/core/GroupSpec";
import * as Spec from "@confect/core/Spec";
export default Test.root("Spec")(function* () {
  yield* Test.suite("isSpec")(function* () {
    yield* Test.fn("checks whether a value is a spec")(() => {
      const spec: unknown = Spec.fromGroups({});

      Assert.strictEquals(Spec.isSpec(spec), true);
      Assert.strictEquals(Spec.isSpec(GroupSpec.make()), false);
    });
  });

  yield* Test.fn("replaces an existing group without mutating earlier specs")(
    () => {
      const original = GroupSpec.withName(
        "notes",
        GroupSpec.make().addFunction(
          FunctionSpec.publicQuery({
            name: "old",
            returns: () => Schema.String,
          }),
        ),
      );
      const replacement = GroupSpec.withName(
        "notes",
        GroupSpec.make().addFunction(
          FunctionSpec.publicQuery({
            name: "current",
            returns: () => Schema.Finite,
          }),
        ),
      );
      const empty = Spec.fromGroups({});
      const before = Spec.fromGroups({ notes: original });
      const after = Spec.fromGroups({
        ...Spec.groups(before),
        notes: replacement,
      });
      Assert.equals(Spec.groups(empty), {});
      Assert.strictEquals(Spec.groups(before).notes, original);
      Assert.strictEquals(Spec.groups(after).notes, replacement);
      Assert.equals(Record.keys(Spec.groups(before).notes.functions), ["old"]);
      Assert.equals(Record.keys(Spec.groups(after).notes.functions), [
        "current",
      ]);
    },
  );

  yield* Test.fn(
    "replaces a bulk binding without changing the source group or forcing its schemas",
  )(() => {
    let evaluated = 0;
    const original = GroupSpec.make().addFunction(
      FunctionSpec.publicQuery({
        name: "old",
        returns: () => {
          evaluated++;
          return Schema.String;
        },
      }),
    );
    const replacement = GroupSpec.makeNode().addFunction(
      FunctionSpec.publicNodeAction({
        name: "current",
        returns: () => {
          evaluated++;
          return Schema.Finite;
        },
      }),
    );
    const input = { service: original };
    const before = Spec.fromGroups(input);
    const after = Spec.fromGroups({
      ...Spec.groups(before),
      service: replacement,
    });
    Assert.strictEquals(input.service, original);
    Assert.strictEquals(evaluated, 0);
    Assert.strictEquals(original.name, "");
    Assert.strictEquals(replacement.name, "");
    Assert.strictEquals(Spec.groups(before).service.runtime, "Convex");
    Assert.strictEquals(Spec.groups(after).service.runtime, "Node");
    Assert.strictEquals(Spec.groups(before).service.name, "service");
    Assert.strictEquals(Spec.groups(after).service.name, "service");
    Assert.equals(Record.keys(Spec.groups(after).service.functions), [
      "current",
    ]);
  });

  yield* Test.fn("assembles root and nested groups at their bound paths")(
    () => {
      const FnReturns = Schema.Array(Schema.String);

      const notes = GroupSpec.make().addFunction(
        FunctionSpec.publicQuery({
          name: "list",
          returns: () => FnReturns,
        }),
      );

      const databaseReader = GroupSpec.make().addFunction(
        FunctionSpec.publicQuery({
          name: "listNotes",
          returns: () => FnReturns,
        }),
      );

      const spec = Spec.fromGroups({
        databaseReader,
        groups: GroupSpec.addGroupsAt(GroupSpec.make(), { notes }),
      });
      const groups = Spec.groups(spec);
      Assert.equals(Record.keys(groups), ["databaseReader", "groups"]);
      Assert.equals(Record.keys(groups.groups.groups), ["notes"]);
      Assert.strictEquals(
        groups.groups.groups.notes.functions,
        notes.functions,
      );
      Assert.strictEquals(groups.databaseReader.name, "databaseReader");
      Assert.strictEquals(groups.groups.name, "groups");
      Assert.strictEquals(groups.groups.groups.notes.name, "notes");
      Assert.equals(Record.keys(groups.databaseReader.functions), [
        "listNotes",
      ]);
      Assert.equals(Record.keys(groups.groups.groups.notes.functions), [
        "list",
      ]);
    },
  );

  yield* Test.fn(
    "places a Node group alongside Convex groups, with no `node` namespace",
  )(() => {
    const FnReturns = Schema.Null;

    const notes = GroupSpec.make().addFunction(
      FunctionSpec.publicQuery({
        name: "list",
        returns: () => Schema.Array(Schema.String),
      }),
    );

    // A Node action group built with `makeNode()` is added at the top level like
    // any Convex group; its runtime lives on the group, not in a `node` namespace.
    const email = GroupSpec.makeNode().addFunction(
      FunctionSpec.publicNodeAction({
        name: "send",
        returns: () => FnReturns,
      }),
    );

    const spec = Spec.fromGroups({ notes, email });

    Assert.equals(Record.keys(Spec.groups(spec)).sort(), ["email", "notes"]);

    Assert.strictEquals("node" in Spec.groups(spec), false);
    Assert.strictEquals(Spec.groups(spec).email.runtime, "Node");
    Assert.strictEquals(Spec.groups(spec).notes.runtime, "Convex");
  });

  yield* Test.fn(
    "retains precise group payload types independently of assembly",
  )(() => {
    const notes = GroupSpec.withName(
      "notes",
      GroupSpec.make().addFunction(
        FunctionSpec.publicQuery({
          name: "current",
          returns: () => Schema.String,
        }),
      ),
    );
    const empty = { [Spec.TypeId]: {} } satisfies Spec.AnyWithProps;
    const spec = { [Spec.TypeId]: { notes } } satisfies Spec.AnyWithProps;
    expectTypeOf<Spec.Groups<typeof empty>>().toBeNever();
    expectTypeOf<Spec.Groups<Spec.Spec>>().toBeNever();
    expectTypeOf<Spec.Groups<typeof spec>>().toEqualTypeOf<typeof notes>();
    expectTypeOf<
      GroupSpec.Name<Spec.Groups<typeof spec>>
    >().toEqualTypeOf<"notes">();
    expectTypeOf(Spec.groups(spec).notes).toEqualTypeOf<typeof notes>();
  });

  yield* Test.fn("validates every bulk binding name")(() => {
    const group = GroupSpec.make();
    for (const name of ["123", "if", "schema"]) {
      assert.throws(
        () => Spec.fromGroups({ [name]: group }),
        /Expected a valid Confect function identifier/,
      );
    }
    Assert.strictEquals(group.name, "");
  });

  yield* Test.fn("preserves special property names as own group bindings")(
    () => {
      const group = GroupSpec.make().addFunction(
        FunctionSpec.publicQuery({ name: "get", returns: () => Schema.String }),
      );
      const spec = Spec.fromGroups({
        ["__proto__"]: group,
        constructor: group,
      });
      const groups = Spec.groups(spec);
      Assert.strictEquals(Record.has(groups, "__proto__"), true);
      Assert.strictEquals(groups.__proto__.name, "__proto__");
      Assert.strictEquals(groups.constructor.name, "constructor");
      Assert.strictEquals(Object.getPrototypeOf(groups), Object.prototype);
      Assert.strictEquals(group.name, "");
    },
  );

  yield* Test.fn("checks group inputs without accumulating their types")(() => {
    expectTypeOf(Spec.fromGroups).returns.toEqualTypeOf<Spec.AnyWithProps>();
    expectTypeOf<{ bad: number }>().not.toExtend<
      Parameters<typeof Spec.fromGroups>[0]
    >();
    expectTypeOf<{ bad: GroupSpec.Any }>().not.toExtend<
      Parameters<typeof Spec.fromGroups>[0]
    >();
  });
});
