import * as ProjectId from "@confect/platform/ProjectId";
import { expect, it } from "@effect/vitest";

it.each([-1, 1.5])("rejects %d as a numeric ID", (value) => {
  expect(() => ProjectId.ProjectId.make(value)).toThrow(
    "Schema validation failed",
  );
});
