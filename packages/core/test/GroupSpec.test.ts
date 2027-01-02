import { expectTypeOf } from "expect-type";
import * as assert from "node:assert/strict";
import { Assert, Test } from "effect/testing";
import * as Record from "effect/Record";
import * as Array from "effect/Array";
import * as MiddlewareAttachment from "@confect/core/MiddlewareAttachment";
import * as GroupSpec from "@confect/core/GroupSpec";
import * as FunctionSpec from "@confect/core/FunctionSpec";
import * as MiddlewareSpec from "@confect/core/MiddlewareSpec";
import * as Schema from "effect/Schema";
import * as Result from "effect/Result";

const queryNamed = <const Name extends string>(name: Name) =>
  FunctionSpec.publicQuery({ name, returns: () => Schema.String });
export default Test.root("GroupSpec")(function* () {
  yield* Test.suite("isGroupSpec")(function* () {
    yield* Test.fn("distinguishes a group from other spec values")(() => {
      const groupSpec: unknown = GroupSpec.make();

      Assert.strictEquals(GroupSpec.isGroupSpec(groupSpec), true);
      Assert.strictEquals(
        GroupSpec.isGroupSpec(
          FunctionSpec.publicQuery({
            name: "list",
            returns: () => Schema.Null,
          }),
        ),
        false,
      );
    });
  });

  yield* Test.suite("functions")(function* () {
    yield* Test.fn("types each function by its own name")(() => {
      const get = queryNamed("get");
      const count = queryNamed("count");
      const group = GroupSpec.make().addFunction(get).addFunction(count);

      expectTypeOf(group.functions.get).toEqualTypeOf<typeof get>();
      expectTypeOf(group.functions).not.toHaveProperty("missing");
    });

    yield* Test.fn(
      "keeps every function at each key when a name is a plain string",
    )(() => {
      const get = queryNamed("get");
      const widened = queryNamed<string>("other");
      const group = GroupSpec.make().addFunction(get).addFunction(widened);

      expectTypeOf(group.functions.get).toEqualTypeOf<
        typeof get | typeof widened
      >();
    });
  });

  yield* Test.suite("experimental_reuseContext")(function* () {
    yield* Test.fn("is opt-in and is not accepted by the Node constructor")(
      () => {
        Assert.strictEquals(GroupSpec.make().experimental_reuseContext, false);
        Assert.strictEquals(
          GroupSpec.make({ experimental_reuseContext: false })
            .experimental_reuseContext,
          false,
        );
        Assert.strictEquals(
          GroupSpec.make({ experimental_reuseContext: true })
            .experimental_reuseContext,
          true,
        );
        expectTypeOf(GroupSpec.makeNode).parameters.toEqualTypeOf<[]>();
        expectTypeOf(GroupSpec.make).parameters.toEqualTypeOf<
          [
            options?:
              | { readonly experimental_reuseContext?: boolean | undefined }
              | undefined,
          ]
        >();
      },
    );

    yield* Test.fn(
      "preserves the option through pure builders without inheriting it or forcing schemas",
    )(() => {
      let evaluated = 0;
      const original = GroupSpec.make({ experimental_reuseContext: true });
      const fn = FunctionSpec.publicQuery({
        name: "list",
        returns: () => {
          evaluated++;
          return Schema.Null;
        },
      });
      const added = original.addFunction(fn);
      class Observe extends MiddlewareSpec.MiddlewareSpec<Observe>()(
        "reuseAudit",
        {
          functionTypes: { query: true, mutation: true, action: true },
        },
      ) {}
      const attached = added.middleware(Observe);
      const renamed = GroupSpec.withName("notes", attached);
      const child = GroupSpec.make().addFunction(fn);
      const combined = GroupSpec.addGroupsAt(renamed, { child });
      for (const group of [original, added, attached, renamed, combined]) {
        Assert.strictEquals(group.experimental_reuseContext, true);
      }
      Assert.strictEquals(
        combined.groups.child.experimental_reuseContext,
        false,
      );
      Assert.equals(original.functions, {});
      Assert.equals(original.middlewareAttachments, []);
      Assert.strictEquals(original.name, "");
      Assert.equals(renamed.groups, {});
      Assert.strictEquals(evaluated, 0);
    });
  });

  yield* Test.suite("name validation")(function* () {
    for (const name of ["123", "if", "schema"]) {
      yield* Test.fn(`rejects the invalid group name ${name}`)(() => {
        assert.throws(
          () => GroupSpec.withName(name, GroupSpec.make()),
          `Expected a valid Confect function identifier, but received: "${name}".`,
        );
      });
    }
  });

  yield* Test.fn(
    "selects matching groups without admitting missing names as child keys",
  )(() => {
    type Notes = GroupSpec.GroupSpec<"Convex", "notes">;
    type Jobs = GroupSpec.GroupSpec<"Node", "jobs">;
    type Children = Notes | Jobs;
    type Parent = GroupSpec.GroupSpec<"Convex", "root", never, Children>;

    expectTypeOf<
      GroupSpec.WithName<Children, "notes" | "missing">
    >().toEqualTypeOf<Notes>();
    expectTypeOf<GroupSpec.WithName<Children, "missing">>().toBeNever();
    expectTypeOf<keyof Parent["groups"]>().toEqualTypeOf<"notes" | "jobs">();
  });

  yield* Test.suite("withName")(function* () {
    yield* Test.fn("returns the input unchanged when the name already matches")(
      () => {
        const group = GroupSpec.withName("notes", GroupSpec.make());

        const renamed = GroupSpec.withName("notes", group);

        Assert.strictEquals(renamed, group);
      },
    );

    yield* Test.fn(
      "returns a fresh copy with the new name and does not mutate the input",
    )(() => {
      const group = GroupSpec.withName("notes", GroupSpec.make());
      const originalName = group.name;

      const renamed = GroupSpec.withName("renamed", group);

      Assert.notStrictEquals<unknown>(renamed, group);
      Assert.strictEquals(renamed.name, "renamed");
      // Input is untouched—no in-place rename, no shared state.
      Assert.strictEquals(group.name, originalName);
    });

    yield* Test.fn("preserves functions and groups in the copy")(() => {
      const child = GroupSpec.make();
      const group = GroupSpec.withName(
        "parent",
        GroupSpec.addGroupsAt(GroupSpec.make(), { child }),
      );

      const renamed = GroupSpec.withName("renamed", group);

      Assert.strictEquals(renamed.groups, group.groups);
      Assert.strictEquals(renamed.functions, group.functions);
    });
  });

  yield* Test.suite("addGroupsAt")(function* () {
    yield* Test.fn(
      "preserves the parent while replacing only matching children",
    )(() => {
      let evaluated = 0;
      const leaf = GroupSpec.make().addFunction(
        FunctionSpec.publicQuery({
          name: "get",
          args: () => {
            evaluated++;
            return { id: Schema.String };
          },
          returns: () => {
            evaluated++;
            return Schema.String;
          },
          error: () => {
            evaluated++;
            return Schema.String;
          },
        }),
      );
      const node = GroupSpec.makeNode().addFunction(
        FunctionSpec.publicNodeAction({
          name: "send",
          returns: () => Schema.Null,
        }),
      );
      const parent = GroupSpec.withName(
        "parent",
        GroupSpec.addGroupsAt(leaf, { keep: leaf, replace: leaf }),
      );
      const input = { replace: node, extra: leaf };
      const assembled = GroupSpec.addGroupsAt(parent, input);

      Assert.strictEquals(evaluated, 0);
      Assert.notStrictEquals(assembled, parent);
      Assert.strictEquals(assembled.name, "parent");
      Assert.strictEquals(assembled.runtime, "Convex");
      Assert.strictEquals(assembled.functions, parent.functions);
      Assert.strictEquals(
        assembled.middlewareAttachments,
        parent.middlewareAttachments,
      );
      Assert.strictEquals(assembled.groups.keep, parent.groups.keep);
      Assert.strictEquals(assembled.groups.replace.runtime, "Node");
      Assert.strictEquals(assembled.groups.replace.name, "replace");
      Assert.strictEquals(parent.groups.replace.runtime, "Convex");
      Assert.equals(Record.keys(parent.groups), ["keep", "replace"]);
      Assert.equals(input, { replace: node, extra: leaf });
      Assert.strictEquals(leaf.name, "");
      Assert.strictEquals(node.name, "");
      Assert.equals(Record.keys(assembled.functions), ["get"]);
      Assert.equals(Record.keys(assembled.groups), [
        "keep",
        "replace",
        "extra",
      ]);
      Assert.equals(Record.keys(assembled.groups.replace.functions), ["send"]);
    });

    yield* Test.fn(
      "accepts Convex children under Node parents and empty child records",
    )(() => {
      const parent = GroupSpec.makeNode();
      const child = GroupSpec.make();
      const assembled = GroupSpec.addGroupsAt(parent, {
        child,
      });
      const empty = GroupSpec.addGroupsAt(assembled, {});
      Assert.strictEquals(assembled.runtime, "Node");
      Assert.strictEquals(assembled.groups.child.runtime, "Convex");
      Assert.strictEquals(empty.groups.child, assembled.groups.child);
      Assert.equals(parent.groups, {});
      Assert.strictEquals(empty.functions, assembled.functions);
      Assert.strictEquals(
        empty.middlewareAttachments,
        assembled.middlewareAttachments,
      );
      Assert.equals(Record.keys(empty.groups), ["child"]);
    });

    yield* Test.fn("validates child names without modifying inputs on failure")(
      () => {
        const parent = GroupSpec.make();
        const child = GroupSpec.make();
        for (const name of ["123", "if", "schema"]) {
          assert.throws(
            () =>
              GroupSpec.addGroupsAt(parent, { valid: child, [name]: child }),
            /Expected a valid Confect function identifier/,
          );
        }
        Assert.equals(parent.groups, {});
        Assert.strictEquals(child.name, "");
      },
    );

    yield* Test.fn("preserves special property names as own child bindings")(
      () => {
        const group = GroupSpec.addGroupsAt(GroupSpec.make(), {
          ["__proto__"]: GroupSpec.make(),
          constructor: GroupSpec.make(),
        });
        Assert.strictEquals(Record.has(group.groups, "__proto__"), true);
        Assert.strictEquals(group.groups.__proto__.name, "__proto__");
        Assert.strictEquals(group.groups.constructor.name, "constructor");
        Assert.strictEquals(
          Object.getPrototypeOf(group.groups),
          Object.prototype,
        );
      },
    );

    yield* Test.fn("checks group inputs without accumulating their types")(
      () => {
        expectTypeOf(
          GroupSpec.addGroupsAt,
        ).returns.toEqualTypeOf<GroupSpec.AnyWithProps>();
        expectTypeOf<GroupSpec.Any>().not.toExtend<
          Parameters<typeof GroupSpec.addGroupsAt>[0]
        >();
        expectTypeOf<{ bad: number }>().not.toExtend<
          Parameters<typeof GroupSpec.addGroupsAt>[1]
        >();
        expectTypeOf<{ bad: GroupSpec.Any }>().not.toExtend<
          Parameters<typeof GroupSpec.addGroupsAt>[1]
        >();
      },
    );
  });

  yield* Test.suite("AddGroups")(function* () {
    yield* Test.fn(
      "models replacement, renaming, mixed runtimes, and empty additions",
    )(() => {
      const get = FunctionSpec.publicQuery({
        name: "get",
        returns: () => Schema.String,
      });
      const send = FunctionSpec.publicNodeAction({
        name: "send",
        returns: () => Schema.Null,
      });
      type Leaf = GroupSpec.GroupSpec<"Convex", "", typeof get>;
      type Node = GroupSpec.GroupSpec<"Node", "", typeof send>;
      type Parent = GroupSpec.NamedAt<
        GroupSpec.GroupSpec<
          "Convex",
          "",
          typeof get,
          GroupSpec.NamedAt<Leaf, "keep"> | GroupSpec.NamedAt<Leaf, "replace">
        >,
        "parent"
      >;
      type Combined = GroupSpec.AddGroups<
        Parent,
        GroupSpec.NamedAt<Node, "replace"> | GroupSpec.NamedAt<Leaf, "extra">
      >;
      expectTypeOf<Combined["name"]>().toEqualTypeOf<"parent">();
      expectTypeOf<Combined["runtime"]>().toEqualTypeOf<"Convex">();
      expectTypeOf<GroupSpec.Functions<Combined>>().toEqualTypeOf<typeof get>();
      expectTypeOf<GroupSpec.GroupNames<Combined>>().toEqualTypeOf<
        "keep" | "replace" | "extra"
      >();
      expectTypeOf<Combined["groups"]["replace"]>().toEqualTypeOf<
        GroupSpec.NamedAt<Node, "replace">
      >();
      expectTypeOf<
        FunctionSpec.Name<GroupSpec.Functions<Combined["groups"]["replace"]>>
      >().toEqualTypeOf<"send">();
      expectTypeOf<Parent["groups"]["replace"]>().toEqualTypeOf<
        GroupSpec.NamedAt<Leaf, "replace">
      >();
      expectTypeOf<
        GroupSpec.AddGroups<Combined, never>
      >().toEqualTypeOf<Combined>();
      type NodeWithChild = GroupSpec.AddGroups<
        Node,
        GroupSpec.NamedAt<Leaf, "child">
      >;
      expectTypeOf<NodeWithChild["runtime"]>().toEqualTypeOf<"Node">();
      expectTypeOf<
        NodeWithChild["groups"]["child"]["runtime"]
      >().toEqualTypeOf<"Convex">();
    });
  });

  yield* Test.suite("middleware options")(function* () {
    class AccessDenied extends Schema.TaggedError<AccessDenied>()(
      "AccessDenied",
      {},
    ) {}

    class RequireRole extends MiddlewareSpec.MiddlewareSpec<RequireRole>()(
      "RequireRole",
      {
        options: () =>
          Schema.Struct({
            roles: Schema.Array(Schema.Literals(["Internal", "Buyer"])),
          }),
        error: () => AccessDenied,
        functionTypes: { query: true, mutation: true, action: true },
      },
    ) {}

    class Observe extends MiddlewareSpec.MiddlewareSpec<Observe>()("Observe", {
      functionTypes: { query: true, mutation: true, action: true },
    }) {}

    const query = FunctionSpec.publicQuery({
      name: "get",
      returns: () => Schema.String,
    });

    yield* Test.fn("requires exactly the declared attachment options")(() => {
      const attached = GroupSpec.make()
        .middleware(RequireRole, { roles: ["Buyer"] })
        .middleware(Observe);
      expectTypeOf<GroupSpec.MiddlewareSpecs<typeof attached>>().toEqualTypeOf<
        typeof RequireRole | typeof Observe
      >();
      // @ts-expect-error - RequireRole requires an options object
      GroupSpec.make().middleware(RequireRole);
      // @ts-expect-error - Unknown is not a declared role
      GroupSpec.make().middleware(RequireRole, { roles: ["Unknown"] });
      // @ts-expect-error - undefined is not an options object
      GroupSpec.make().middleware(RequireRole, undefined);
      // @ts-expect-error - Observe does not accept options
      GroupSpec.make().middleware(Observe, {});
    });

    yield* Test.fn(
      "accepts the options schema's type rather than its encoded input",
    )(() => {
      class Limit extends MiddlewareSpec.MiddlewareSpec<Limit>()("Limit", {
        options: () => Schema.Struct({ limit: Schema.FiniteFromString }),
        functionTypes: { query: true, mutation: false, action: false },
      }) {}
      const group = GroupSpec.make().middleware(Limit, { limit: 5 });
      Assert.equals(group.middlewareAttachments[0]?.options, { limit: 5 });
      // @ts-expect-error - limit must be a decoded number
      GroupSpec.make().middleware(Limit, { limit: "5" });
    });

    yield* Test.fn("preserves optionless members in mixed attachment types")(
      () => {
        const mixed = GroupSpec.make()
          .middleware(Observe)
          .middleware(RequireRole, { roles: ["Internal"] });

        expectTypeOf<
          (typeof mixed.middlewareAttachments)[number]
        >().toEqualTypeOf<
          | MiddlewareAttachment.MiddlewareAttachment<typeof Observe>
          | MiddlewareAttachment.MiddlewareAttachment<typeof RequireRole>
        >();
        expectTypeOf<
          (typeof mixed.middlewareAttachments)[number]["options"]
        >().toEqualTypeOf<
          MiddlewareSpec.Options<typeof RequireRole> | undefined
        >();
        Assert.equals(
          Array.map(mixed.middlewareAttachments, ({ options }) => options),
          [undefined, { roles: ["Internal"] }],
        );
      },
    );

    yield* Test.fn(
      "preserves attachments and derived specs through every group copy",
    )(() => {
      const group = GroupSpec.make()
        .middleware(RequireRole, { roles: ["Internal"] })
        .middleware(Observe);

      for (const copy of [
        group,
        group.addFunction(query),
        GroupSpec.addGroupsAt(group, { child: GroupSpec.make() }),
        GroupSpec.addGroupsAt(group, { alias: GroupSpec.make() }),
        GroupSpec.withName("renamed", group),
      ]) {
        Assert.strictEquals(
          copy.middlewareAttachments,
          group.middlewareAttachments,
        );
        Assert.equals(copy.middlewareSpecs, [RequireRole, Observe]);
        Assert.strictEquals(Record.has(copy, "middlewareSpecs"), false);
      }
      Assert.equals(group.functions, {});
      Assert.equals(group.groups, {});
      Assert.strictEquals(group.name, "");
    });

    yield* Test.fn(
      "allows different options at both attachment levels and across their boundary",
    )(() => {
      const internal = query.middleware(RequireRole, { roles: ["Internal"] });
      const group = GroupSpec.make().middleware(RequireRole, {
        roles: ["Buyer"],
      });
      Assert.equals(
        GroupSpec.validateMiddleware(
          GroupSpec.make().addFunction(
            internal.middleware(RequireRole, { roles: ["Buyer"] }),
          ),
        ),
        Result.succeed(undefined),
      );
      Assert.equals(
        GroupSpec.validateMiddleware(
          group
            .middleware(RequireRole, { roles: ["Internal"] })
            .addFunction(query),
        ),
        Result.succeed(undefined),
      );
      Assert.equals(
        GroupSpec.validateMiddleware(group.addFunction(internal)),
        Result.succeed(undefined),
      );
      Assert.equals(
        GroupSpec.validateMiddleware(
          GroupSpec.make()
            .addFunction(internal)
            .middleware(RequireRole, { roles: ["Buyer"] }),
        ),
        Result.succeed(undefined),
      );
    });

    yield* Test.fn(
      "rejects equivalent instances only during validation, including group/function overlaps",
    )(() => {
      const first = query.middleware(RequireRole, { roles: ["Internal"] });
      const second = first.middleware(RequireRole, { roles: ["Internal"] });
      const group = GroupSpec.make().middleware(RequireRole, {
        roles: ["Internal"],
      });
      for (const candidate of [
        GroupSpec.make().addFunction(second),
        group.middleware(RequireRole, { roles: ["Internal"] }),
        group.addFunction(first),
        GroupSpec.make()
          .addFunction(first)
          .middleware(RequireRole, { roles: ["Internal"] }),
      ]) {
        Assert.equals(
          GroupSpec.validateMiddleware(candidate),
          Result.fail(
            MiddlewareAttachment.ValidationError.EquivalentOptions({
              middlewareKey: "RequireRole",
              location:
                candidate.middlewareAttachments.length === 2
                  ? 'group ""'
                  : 'function "get"',
              previousIndex: 0,
              attachmentIndex: 1,
            }),
          ),
        );
      }
    });

    yield* Test.fn(
      "propagates child failures and stops before evaluating later children",
    )(() => {
      class Unreachable extends MiddlewareSpec.MiddlewareSpec<Unreachable>()(
        "Unreachable",
        {
          options: (): Schema.Schema<string> => {
            throw new Error("later child evaluated");
          },
          functionTypes: { query: true, mutation: false, action: false },
        },
      ) {}
      const invalid = GroupSpec.make()
        .middleware(RequireRole, { roles: ["Internal"] })
        .middleware(RequireRole, { roles: ["Internal"] });
      const later = GroupSpec.make().middleware(Unreachable, "value");

      Assert.equals(
        GroupSpec.validateMiddleware(
          GroupSpec.addGroupsAt(GroupSpec.make(), { invalid, later }),
        ),
        Result.fail(
          MiddlewareAttachment.ValidationError.EquivalentOptions({
            middlewareKey: "RequireRole",
            location: 'group "invalid"',
            previousIndex: 0,
            attachmentIndex: 1,
          }),
        ),
      );
    });
  });
});
