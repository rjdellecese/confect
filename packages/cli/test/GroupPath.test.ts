import * as Formatter from "effect/Formatter";
import { Assert, Test } from "effect/testing";
import * as RuntimeMarker from "./RuntimeMarker";
import { GroupSpec, Spec } from "@confect/core";
import * as Option from "effect/Option";
import * as GroupPath from "@confect/cli/GroupPath";

export default Test.root("GroupPath")(function* () {
  yield* Test.suite("GroupPath.getGroupSpec")(function* () {
    const spec = Spec.fromGroups({
      users: GroupSpec.make(),
      posts: GroupSpec.addGroupsAt(GroupSpec.make(), {
        drafts: GroupSpec.make(),
        published: GroupSpec.addGroupsAt(GroupSpec.make(), {
          archived: GroupSpec.make(),
        }),
      }),
    });

    for (const { segments, name } of [
      { segments: ["users"], name: "users" },
      { segments: ["posts"], name: "posts" },
      { segments: ["posts", "drafts"], name: "drafts" },
      { segments: ["posts", "published"], name: "published" },
      { segments: ["posts", "published", "archived"], name: "archived" },
    ] as const) {
      yield* Test.fn(`looks up ${Formatter.format(segments)}`)(() => {
        const group = GroupPath.getGroupSpec(spec, GroupPath.make(segments));
        Assert.equals(
          Option.map(group, (value) => value.name),
          Option.some(name),
        );
      });
    }

    for (const { segments } of [
      { segments: ["missing"] },
      { segments: ["posts", "missing"] },
      { segments: ["posts", "missing", "drafts"] },
      { segments: ["posts", "published", "missing"] },
    ] as const) {
      yield* Test.fn(`returns none for ${Formatter.format(segments)}`)(() => {
        Assert.equals(
          GroupPath.getGroupSpec(spec, GroupPath.make(segments)),
          Option.none(),
        );
      });
    }

    yield* Test.fn("returns none for an empty spec")(() => {
      Assert.equals(
        GroupPath.getGroupSpec(Spec.fromGroups({}), GroupPath.make(["users"])),
        Option.none(),
      );
    });
  });

  yield* Test.test(
    "recognizes GroupModulePathIsNotATypeScriptFileError by its runtime marker across module copies",
  )(function* () {
    const copy = yield* RuntimeMarker.reimport<typeof GroupPath>("GroupPath");
    yield* RuntimeMarker.verify({
      original: GroupPath.GroupModulePathIsNotATypeScriptFileError,
      copy: copy.GroupModulePathIsNotATypeScriptFileError,
      typeId:
        "~@confect/cli/GroupPath/GroupModulePathIsNotATypeScriptFileError",
      fields: { path: "notes.js" },
      wire: {
        _tag: "GroupModulePathIsNotATypeScriptFileError",
        path: "notes.js",
      },
    });
  });
});
