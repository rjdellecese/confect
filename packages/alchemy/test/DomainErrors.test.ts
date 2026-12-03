import * as DomainErrors from "../src/internal/DomainErrors";
import * as RuntimeMarker from "./RuntimeMarker";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";

it.effect(
  "recognizes its errors by their runtime markers across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("../src/internal/DomainErrors"),
      );
      yield* RuntimeMarker.verify({
        original: DomainErrors.ProjectTeamChange,
        copy: copy.ProjectTeamChange,
        typeId: "~@confect/alchemy/internal/DomainErrors/ProjectTeamChange",
        fields: { projectId: 1, teamId: 2, requestedTeamId: 3 },
        wire: {
          _tag: "ProjectTeamChange",
          projectId: 1,
          teamId: 2,
          requestedTeamId: 3,
        },
      });
      yield* RuntimeMarker.verify({
        original: DomainErrors.AmbiguousProject,
        copy: copy.AmbiguousProject,
        typeId: "~@confect/alchemy/internal/DomainErrors/AmbiguousProject",
        fields: { teamId: 2, projectName: "notes", projectIds: [1, 4] },
        wire: {
          _tag: "AmbiguousProject",
          teamId: 2,
          projectName: "notes",
          projectIds: [1, 4],
        },
      });
      yield* RuntimeMarker.verify({
        original: DomainErrors.DeploymentIdentityChange,
        copy: copy.DeploymentIdentityChange,
        typeId:
          "~@confect/alchemy/internal/DomainErrors/DeploymentIdentityChange",
        fields: {
          deploymentName: "happy-otter-123",
          field: "region",
          current: "aws-us-east-1",
          requested: "aws-eu-west-1",
        },
        wire: {
          _tag: "DeploymentIdentityChange",
          deploymentName: "happy-otter-123",
          field: "region",
          current: "aws-us-east-1",
          requested: "aws-eu-west-1",
        },
      });
      yield* RuntimeMarker.verify({
        original: DomainErrors.UnsupportedLocalDeployment,
        copy: copy.UnsupportedLocalDeployment,
        typeId:
          "~@confect/alchemy/internal/DomainErrors/UnsupportedLocalDeployment",
        fields: { deploymentName: "local-notes" },
        wire: {
          _tag: "UnsupportedLocalDeployment",
          deploymentName: "local-notes",
        },
      });
      yield* RuntimeMarker.verify({
        original: DomainErrors.AmbiguousDeployment,
        copy: copy.AmbiguousDeployment,
        typeId: "~@confect/alchemy/internal/DomainErrors/AmbiguousDeployment",
        fields: { projectId: 1, reference: "dev/notes" },
        wire: {
          _tag: "AmbiguousDeployment",
          projectId: 1,
          reference: "dev/notes",
        },
      });
      yield* RuntimeMarker.verify({
        original: DomainErrors.DeployKeyRecoveryRequired,
        copy: copy.DeployKeyRecoveryRequired,
        typeId:
          "~@confect/alchemy/internal/DomainErrors/DeployKeyRecoveryRequired",
        fields: {
          deploymentName: "happy-otter-123",
          keyName: "ci",
          keyIds: [7],
          reason: "key not found",
        },
        wire: {
          _tag: "DeployKeyRecoveryRequired",
          deploymentName: "happy-otter-123",
          keyName: "ci",
          keyIds: [7],
          reason: "key not found",
        },
      });
      yield* RuntimeMarker.verify({
        original: DomainErrors.DeployKeyChangeRequiresNewResource,
        copy: copy.DeployKeyChangeRequiresNewResource,
        typeId:
          "~@confect/alchemy/internal/DomainErrors/DeployKeyChangeRequiresNewResource",
        fields: { deploymentName: "happy-otter-123", keyId: 7, field: "name" },
        wire: {
          _tag: "DeployKeyChangeRequiresNewResource",
          deploymentName: "happy-otter-123",
          keyId: 7,
          field: "name",
        },
      });
      yield* RuntimeMarker.verify({
        original: DomainErrors.ConflictingEnvironmentNames,
        copy: copy.ConflictingEnvironmentNames,
        typeId:
          "~@confect/alchemy/internal/DomainErrors/ConflictingEnvironmentNames",
        fields: { names: ["Type", "FQN"] },
        wire: { _tag: "ConflictingEnvironmentNames", names: ["Type", "FQN"] },
      });
      yield* RuntimeMarker.verify({
        original: DomainErrors.ReservedEnvironmentVariableName,
        copy: copy.ReservedEnvironmentVariableName,
        typeId:
          "~@confect/alchemy/internal/DomainErrors/ReservedEnvironmentVariableName",
        fields: { variableName: "__proto__" },
        wire: {
          _tag: "ReservedEnvironmentVariableName",
          variableName: "__proto__",
        },
      });
      yield* RuntimeMarker.verify({
        original: DomainErrors.UnreadableEnvironmentVariable,
        copy: copy.UnreadableEnvironmentVariable,
        typeId:
          "~@confect/alchemy/internal/DomainErrors/UnreadableEnvironmentVariable",
        fields: { variableName: "SECRET" },
        wire: { _tag: "UnreadableEnvironmentVariable", variableName: "SECRET" },
      });
      yield* RuntimeMarker.verify({
        original: DomainErrors.UnresolvedEnvironmentVariableNames,
        copy: copy.UnresolvedEnvironmentVariableNames,
        typeId:
          "~@confect/alchemy/internal/DomainErrors/UnresolvedEnvironmentVariableNames",
        fields: {},
        wire: { _tag: "UnresolvedEnvironmentVariableNames" },
      });
      yield* RuntimeMarker.verify({
        original: DomainErrors.EnvironmentTargetChange,
        copy: copy.EnvironmentTargetChange,
        typeId:
          "~@confect/alchemy/internal/DomainErrors/EnvironmentTargetChange",
        fields: { url: "https://happy-otter-123.convex.cloud" },
        wire: {
          _tag: "EnvironmentTargetChange",
          url: "https://happy-otter-123.convex.cloud",
        },
      });
      yield* RuntimeMarker.verify({
        original: DomainErrors.AuthoritativeEnvironmentVariableIdentityChange,
        copy: copy.AuthoritativeEnvironmentVariableIdentityChange,
        typeId:
          "~@confect/alchemy/internal/DomainErrors/AuthoritativeEnvironmentVariableIdentityChange",
        fields: { field: "name" },
        wire: {
          _tag: "AuthoritativeEnvironmentVariableIdentityChange",
          field: "name",
        },
      });
    }),
);
