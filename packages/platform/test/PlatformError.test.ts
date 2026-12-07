import * as PlatformError from "@confect/platform/PlatformError";
import * as ConvexCodes from "./ConvexCodes";
import * as RuntimeMarker from "./RuntimeMarker";
import { expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";

it.effect(
  "recognizes its errors by their runtime markers across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("@confect/platform/PlatformError"),
      );
      yield* RuntimeMarker.verify({
        original: PlatformError.InvalidRequest,
        copy: copy.InvalidRequest,
        typeId: "~@confect/platform/PlatformError/InvalidRequest",
        fields: { operation: "getProject" },
        wire: { _tag: "InvalidRequest", operation: "getProject" },
      });
      yield* RuntimeMarker.verify({
        original: PlatformError.TransportError,
        copy: copy.TransportError,
        typeId: "~@confect/platform/PlatformError/TransportError",
        fields: { operation: "getProject" },
        wire: { _tag: "TransportError", operation: "getProject" },
      });
      yield* RuntimeMarker.verify({
        original: PlatformError.BadRequest,
        copy: copy.BadRequest,
        typeId: "~@confect/platform/PlatformError/BadRequest",
        fields: {
          operation: "getProject",
          status: 400,
          code: "BadInput",
          message: "Invalid input",
        },
        wire: {
          _tag: "BadRequest",
          operation: "getProject",
          status: 400,
          code: "BadInput",
          message: "Invalid input",
        },
      });
      yield* RuntimeMarker.verify({
        original: PlatformError.Unauthorized,
        copy: copy.Unauthorized,
        typeId: "~@confect/platform/PlatformError/Unauthorized",
        fields: {
          operation: "getProject",
          status: 401,
          code: "Code",
          message: "Explanation",
        },
        wire: {
          _tag: "Unauthorized",
          operation: "getProject",
          status: 401,
          code: "Code",
          message: "Explanation",
        },
      });
      yield* RuntimeMarker.verify({
        original: PlatformError.Forbidden,
        copy: copy.Forbidden,
        typeId: "~@confect/platform/PlatformError/Forbidden",
        fields: {
          operation: "getProject",
          status: 403,
          code: "Code",
          message: "Explanation",
        },
        wire: {
          _tag: "Forbidden",
          operation: "getProject",
          status: 403,
          code: "Code",
          message: "Explanation",
        },
      });
      yield* RuntimeMarker.verify({
        original: PlatformError.NotFound,
        copy: copy.NotFound,
        typeId: "~@confect/platform/PlatformError/NotFound",
        fields: {
          operation: "getProject",
          status: 404,
          code: "ProjectNotFound",
          message: "No such project",
        },
        wire: {
          _tag: "NotFound",
          operation: "getProject",
          status: 404,
          code: "ProjectNotFound",
          message: "No such project",
        },
      });
      yield* RuntimeMarker.verify({
        original: PlatformError.RequestTimeout,
        copy: copy.RequestTimeout,
        typeId: "~@confect/platform/PlatformError/RequestTimeout",
        fields: {
          operation: "getProject",
          status: 408,
          code: "Code",
          message: "Explanation",
        },
        wire: {
          _tag: "RequestTimeout",
          operation: "getProject",
          status: 408,
          code: "Code",
          message: "Explanation",
        },
      });
      yield* RuntimeMarker.verify({
        original: PlatformError.Conflict,
        copy: copy.Conflict,
        typeId: "~@confect/platform/PlatformError/Conflict",
        fields: {
          operation: "createProject",
          status: 409,
          code: "Code",
          message: "Explanation",
        },
        wire: {
          _tag: "Conflict",
          operation: "createProject",
          status: 409,
          code: "Code",
          message: "Explanation",
        },
      });
      yield* RuntimeMarker.verify({
        original: PlatformError.TooManyRequests,
        copy: copy.TooManyRequests,
        typeId: "~@confect/platform/PlatformError/TooManyRequests",
        fields: {
          operation: "getProject",
          status: 429,
          code: "Code",
          message: "Explanation",
        },
        wire: {
          _tag: "TooManyRequests",
          operation: "getProject",
          status: 429,
          code: "Code",
          message: "Explanation",
        },
      });
      yield* RuntimeMarker.verify({
        original: PlatformError.InternalServerError,
        copy: copy.InternalServerError,
        typeId: "~@confect/platform/PlatformError/InternalServerError",
        fields: {
          operation: "getProject",
          status: 500,
          code: "Code",
          message: "Explanation",
        },
        wire: {
          _tag: "InternalServerError",
          operation: "getProject",
          status: 500,
          code: "Code",
          message: "Explanation",
        },
      });
      yield* RuntimeMarker.verify({
        original: PlatformError.ServiceUnavailable,
        copy: copy.ServiceUnavailable,
        typeId: "~@confect/platform/PlatformError/ServiceUnavailable",
        fields: {
          operation: "getProject",
          status: 503,
          code: "Code",
          message: "Explanation",
        },
        wire: {
          _tag: "ServiceUnavailable",
          operation: "getProject",
          status: 503,
          code: "Code",
          message: "Explanation",
        },
      });
      yield* RuntimeMarker.verify({
        original: PlatformError.HttpError,
        copy: copy.HttpError,
        typeId: "~@confect/platform/PlatformError/HttpError",
        fields: {
          operation: "getProject",
          status: 502,
          code: "Code",
          message: "Explanation",
        },
        wire: {
          _tag: "HttpError",
          operation: "getProject",
          status: 502,
          code: "Code",
          message: "Explanation",
        },
      });
      yield* RuntimeMarker.verify({
        original: PlatformError.InvalidResponse,
        copy: copy.InvalidResponse,
        typeId: "~@confect/platform/PlatformError/InvalidResponse",
        fields: { operation: "getProject" },
        wire: { _tag: "InvalidResponse", operation: "getProject" },
      });
      yield* RuntimeMarker.verify({
        original: PlatformError.InvalidPagination,
        copy: copy.InvalidPagination,
        typeId: "~@confect/platform/PlatformError/InvalidPagination",
        fields: { operation: "streamProjects" },
        wire: { _tag: "InvalidPagination", operation: "streamProjects" },
      });
      yield* RuntimeMarker.verify({
        original: PlatformError.InvalidTeamConfiguration,
        copy: copy.InvalidTeamConfiguration,
        typeId: "~@confect/platform/PlatformError/InvalidTeamConfiguration",
        fields: {
          operation: "createTeam",
          status: 400,
          code: "Code",
          message: "Explanation",
        },
        wire: {
          _tag: "InvalidTeamConfiguration",
          operation: "createTeam",
          status: 400,
          code: "Code",
          message: "Explanation",
        },
      });
      yield* RuntimeMarker.verify({
        original: PlatformError.TeamCreationForbidden,
        copy: copy.TeamCreationForbidden,
        typeId: "~@confect/platform/PlatformError/TeamCreationForbidden",
        fields: {
          operation: "createTeam",
          status: 403,
          code: "Code",
          message: "Explanation",
        },
        wire: {
          _tag: "TeamCreationForbidden",
          operation: "createTeam",
          status: 403,
          code: "Code",
          message: "Explanation",
        },
      });
      yield* RuntimeMarker.verify({
        original: PlatformError.TeamAccessTokenForbidden,
        copy: copy.TeamAccessTokenForbidden,
        typeId: "~@confect/platform/PlatformError/TeamAccessTokenForbidden",
        fields: {
          operation: "createTeamAccessToken",
          status: 403,
          code: "Code",
          message: "Explanation",
        },
        wire: {
          _tag: "TeamAccessTokenForbidden",
          operation: "createTeamAccessToken",
          status: 403,
          code: "Code",
          message: "Explanation",
        },
      });
      yield* RuntimeMarker.verify({
        original: PlatformError.TeamNotFound,
        copy: copy.TeamNotFound,
        typeId: "~@confect/platform/PlatformError/TeamNotFound",
        fields: {
          operation: "getProjectBySlug",
          status: 404,
          code: "TeamNotFound",
          message: "No such team",
        },
        wire: {
          _tag: "TeamNotFound",
          operation: "getProjectBySlug",
          status: 404,
          code: "TeamNotFound",
          message: "No such team",
        },
      });
      yield* RuntimeMarker.verify({
        original: PlatformError.ProjectNotFound,
        copy: copy.ProjectNotFound,
        typeId: "~@confect/platform/PlatformError/ProjectNotFound",
        fields: {
          operation: "getProjectBySlug",
          status: 404,
          code: "ProjectNotFound",
          message: "No such project",
        },
        wire: {
          _tag: "ProjectNotFound",
          operation: "getProjectBySlug",
          status: 404,
          code: "ProjectNotFound",
          message: "No such project",
        },
      });
      yield* RuntimeMarker.verify({
        original: PlatformError.DeploymentNotFound,
        copy: copy.DeploymentNotFound,
        typeId: "~@confect/platform/PlatformError/DeploymentNotFound",
        fields: {
          operation: "getProjectDeployment",
          status: 404,
          code: "DeploymentNotFound",
          message: "No such deployment",
        },
        wire: {
          _tag: "DeploymentNotFound",
          operation: "getProjectDeployment",
          status: 404,
          code: "DeploymentNotFound",
          message: "No such deployment",
        },
      });
    }),
);

it.effect.each(ConvexCodes.codes)(
  "names Convex's %s code with an error recognized across module copies",
  (code) =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("@confect/platform/PlatformError"),
      );
      yield* ConvexCodes.named[code].verify(copy);
    }),
);

it("tags every coded error with its code, except the usage limit ID", () => {
  const renamed = Array.filter(
    ConvexCodes.codes,
    (code) => ConvexCodes.named[code].tag !== code,
  );
  expect(renamed).toEqual(["InvalidId"]);
  expect(ConvexCodes.named.InvalidId.tag).toBe("InvalidUsageLimitId");
});
