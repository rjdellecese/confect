import { Assert, Test } from "effect/testing";
import { FunctionSpec, GroupSpec, Spec } from "@confect/core";
import * as Equal from "effect/Equal";
import * as HashSet from "effect/HashSet";
import * as Schema from "effect/Schema";
import * as FunctionPath from "@confect/cli/FunctionPath";
import * as FunctionPaths from "@confect/cli/FunctionPaths";
import * as GroupPath from "@confect/cli/GroupPath";

/**
 * Helper to create a FunctionPath from group path segments and function name.
 */
const makeFunctionPath = (
  groupSegments: readonly [string, ...Array<string>],
  name: string,
): FunctionPath.FunctionPath =>
  FunctionPath.FunctionPath.make({
    groupPath: GroupPath.make(groupSegments),
    name,
  });

export default Test.root("FunctionPaths")(function* () {
  yield* Test.suite("FunctionPaths.make")(function* () {
    yield* Test.fn("empty spec")(() => {
      const spec = Spec.fromGroups({});

      const result = FunctionPaths.make(spec);

      Assert.strictEquals(Equal.equals(result, HashSet.empty()), true);
    });

    yield* Test.fn("spec with one group with no functions")(() => {
      const spec = Spec.fromGroups({ myGroup: GroupSpec.make() });

      const result = FunctionPaths.make(spec);

      Assert.strictEquals(Equal.equals(result, HashSet.empty()), true);
    });

    yield* Test.fn(
      "retains each function's full path across roots, parents and nested siblings",
    )(() => {
      const group = GroupSpec.make().addFunction(
        FunctionSpec.publicQuery({ name: "list", returns: () => Schema.Null }),
      );
      const publish = FunctionSpec.publicMutation({
        name: "publish",
        returns: () => Schema.Null,
      });
      const spec = Spec.fromGroups({
        users: group,
        posts: GroupSpec.addGroupsAt(group, {
          drafts: group.addFunction(publish),
          published: GroupSpec.addGroupsAt(GroupSpec.make(), {
            archived: group,
          }),
        }),
      });
      Assert.equals(
        FunctionPaths.make(spec),
        HashSet.make(
          makeFunctionPath(["users"], "list"),
          makeFunctionPath(["posts"], "list"),
          makeFunctionPath(["posts", "drafts"], "list"),
          makeFunctionPath(["posts", "drafts"], "publish"),
          makeFunctionPath(["posts", "published", "archived"], "list"),
        ),
      );
    });

    yield* Test.fn("includes all function types (query, mutation, action)")(
      () => {
        const spec = Spec.fromGroups({
          api: GroupSpec.make()
            .addFunction(
              FunctionSpec.publicQuery({
                name: "publicQuery",
                returns: () => Schema.Null,
              }),
            )
            .addFunction(
              FunctionSpec.internalQuery({
                name: "internalQuery",
                returns: () => Schema.Null,
              }),
            )
            .addFunction(
              FunctionSpec.publicMutation({
                name: "publicMutation",
                returns: () => Schema.Null,
              }),
            )
            .addFunction(
              FunctionSpec.internalMutation({
                name: "internalMutation",
                returns: () => Schema.Null,
              }),
            )
            .addFunction(
              FunctionSpec.publicAction({
                name: "publicAction",
                returns: () => Schema.Null,
              }),
            )
            .addFunction(
              FunctionSpec.internalAction({
                name: "internalAction",
                returns: () => Schema.Null,
              }),
            ),
        });

        const result = FunctionPaths.make(spec);

        Assert.strictEquals(
          Equal.equals(
            result,
            HashSet.make(
              makeFunctionPath(["api"], "publicQuery"),
              makeFunctionPath(["api"], "internalQuery"),
              makeFunctionPath(["api"], "publicMutation"),
              makeFunctionPath(["api"], "internalMutation"),
              makeFunctionPath(["api"], "publicAction"),
              makeFunctionPath(["api"], "internalAction"),
            ),
          ),
          true,
        );
      },
    );
  });
});
