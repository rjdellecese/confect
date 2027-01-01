import { Test } from "effect/testing";
import * as ProjectRoot from "@confect/cli/ProjectRoot";
import * as RuntimeMarker from "./RuntimeMarker";

export default Test.root("ProjectRoot")(function* () {
  yield* Test.test(
    "recognizes ProjectRootNotFoundError by its runtime marker across module copies",
  )(function* () {
    const copy =
      yield* RuntimeMarker.reimport<typeof ProjectRoot>("ProjectRoot");
    yield* RuntimeMarker.verify({
      original: ProjectRoot.ProjectRootNotFoundError,
      copy: copy.ProjectRootNotFoundError,
      typeId: "~@confect/cli/ProjectRoot/ProjectRootNotFoundError",
      fields: {},
      wire: { _tag: "ProjectRootNotFoundError" },
    });
  });
});
