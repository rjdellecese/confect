import * as ProjectRoot from "@confect/cli/ProjectRoot";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as RuntimeMarker from "./RuntimeMarker";

it.effect(
  "recognizes ProjectRootNotFoundError by its runtime marker across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("@confect/cli/ProjectRoot"),
      );
      yield* RuntimeMarker.verify({
        original: ProjectRoot.ProjectRootNotFoundError,
        copy: copy.ProjectRootNotFoundError,
        typeId: "~@confect/cli/ProjectRoot/ProjectRootNotFoundError",
        fields: {},
        wire: { _tag: "ProjectRootNotFoundError" },
      });
    }),
);
