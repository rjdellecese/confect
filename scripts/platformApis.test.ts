import { expect, it } from "@effect/vitest";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as DeploymentApi from "../packages/platform/src/internal/_generated/DeploymentApi.js";
import * as ManagementApi from "../packages/platform/src/internal/_generated/ManagementApi.js";

const s3 = {
  logStreamType: "s3Export",
  id: "mirror",
  status: { type: "active" },
  bucket: "exports",
  region: "us-east-1",
  accessKeyId: "example",
  prefix: null,
  period: "daily",
  selection: { _other: "included", billing: "excluded" },
};

it("merges allOf parts into one object and ignores undocumented fields", () => {
  const decoded = Schema.decodeUnknownResult(DeploymentApi.LogStreamConfig)({
    ...s3,
    secretAccessKey: "write-only",
  });
  expect(decoded).toEqual(Result.succeed(s3));
});

it.each([
  { id: undefined },
  { status: { type: "failed" } },
  { logStreamType: "webhook" },
  { period: null },
  { selection: "included" },
])("rejects a log stream that misses a merged requirement: %j", (overrides) => {
  const result = Schema.decodeUnknownResult(DeploymentApi.LogStreamConfig)({
    ...s3,
    ...overrides,
  });
  expect(result._tag).toBe("Failure");
});

const deployKey = {
  id: 1,
  name: "ci",
  creationTime: 1_700_000_000_000,
  allowedActions: ["deployment:deploy", "deployment:introduced-later"],
};

it("reads deploy key actions newer than the document and still checks issued ones", () => {
  expect(
    Schema.decodeResult(ManagementApi.PlatformDeployKeyResponse)(deployKey),
  ).toEqual(Result.succeed(deployKey));
  expect(
    Schema.decodeUnknownResult(ManagementApi.PlatformCreateDeployKeyArgs)({
      name: "ci",
      allowedActions: deployKey.allowedActions,
    })._tag,
  ).toBe("Failure");
});
