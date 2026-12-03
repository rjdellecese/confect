import * as Effect from "effect/Effect";
import * as RuntimeMarker from "./RuntimeMarker";
import { GroupSpec, Spec } from "@confect/core";
import { describe, expect, test, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as GroupPath from "@confect/cli/GroupPath";

describe("GroupPath.getGroupSpec", () => {
  const spec = Spec.fromGroups({
    users: GroupSpec.make(),
    posts: GroupSpec.addGroupsAt(GroupSpec.make(), {
      drafts: GroupSpec.make(),
      published: GroupSpec.addGroupsAt(GroupSpec.make(), {
        archived: GroupSpec.make(),
      }),
    }),
  });

  test.each([
    { segments: ["users"], name: "users" },
    { segments: ["posts"], name: "posts" },
    { segments: ["posts", "drafts"], name: "drafts" },
    { segments: ["posts", "published"], name: "published" },
    { segments: ["posts", "published", "archived"], name: "archived" },
  ] as const)("looks up $segments", ({ segments, name }) => {
    const group = GroupPath.getGroupSpec(spec, GroupPath.make(segments));
    expect(Option.map(group, (value) => value.name)).toEqual(Option.some(name));
  });

  test.each([
    { segments: ["missing"] },
    { segments: ["posts", "missing"] },
    { segments: ["posts", "missing", "drafts"] },
    { segments: ["posts", "published", "missing"] },
  ] as const)("returns none for $segments", ({ segments }) => {
    expect(GroupPath.getGroupSpec(spec, GroupPath.make(segments))).toEqual(
      Option.none(),
    );
  });

  test("returns none for an empty spec", () => {
    expect(
      GroupPath.getGroupSpec(Spec.fromGroups({}), GroupPath.make(["users"])),
    ).toEqual(Option.none());
  });
});

it.effect(
  "recognizes GroupModulePathIsNotATypeScriptFileError by its runtime marker across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("@confect/cli/GroupPath"),
      );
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
    }),
);
