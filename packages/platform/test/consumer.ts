import {
  DeployKeyName,
  DeploymentClient,
  ManagementClient,
  PlatformError,
  ProjectId,
  TeamId,
} from "@confect/platform";
import * as DeploymentName from "@confect/platform/DeploymentName";
import type * as DeploymentApi from "@confect/platform/DeploymentApi";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

export const project = (client: ManagementClient.Service) =>
  client.getProject(ProjectId.ProjectId.make(1));

export const projects = (client: ManagementClient.Service) =>
  client.streamProjects(TeamId.TeamId.make(2));

export const deployment = (client: ManagementClient.Service) =>
  client.createDeployment(ProjectId.ProjectId.make(1), { type: "preview" });

export const key = (client: ManagementClient.Service) =>
  client.createDeployKey(DeploymentName.DeploymentName.make("test-123"), {
    name: DeployKeyName.DeployKeyName.make("ci"),
  });

export const variables = (client: DeploymentClient.Service) =>
  client.listEnvironmentVariables;

export const deploymentInfo = (client: DeploymentClient.Service) =>
  client.getDeploymentInfo;

export const resumeSync = (
  page: DeploymentApi.DataSyncResponse,
): DeploymentApi.DataSyncArgs =>
  page.pagination.hasMore ? { cursor: page.pagination.nextCursor } : {};

export const failure = (error: unknown) =>
  PlatformError.ProjectNotFound.is(error);

const fetchResponse = Object.assign(
  (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const { pathname } = new URL(request.url);
    return Promise.resolve(
      Response.json(
        pathname === "/v1/teams/2/projects"
          ? { items: [], pagination: { hasMore: false } }
          : { kind: "selfHosted" },
      ),
    );
  },
  { preconnect: () => {} },
);

const checkClients = Effect.gen(function* () {
  const managementClient = yield* ManagementClient.make(
    Redacted.make("synthetic-token"),
  );
  const deploymentClient = yield* DeploymentClient.make(
    "https://example.test",
    Redacted.make("synthetic-key"),
  );
  const teamProjects = yield* Stream.runCollect(projects(managementClient));
  const info = yield* deploymentInfo(deploymentClient);
  if (teamProjects.length !== 0 || info.kind !== "selfHosted") {
    return yield* Effect.die("Unexpected platform client response");
  }
});

await FetchHttpClient.layer.pipe(
  Layer.build,
  Effect.flatMap((context) => Effect.provideContext(checkClients, context)),
  Effect.provideService(FetchHttpClient.Fetch, fetchResponse),
  Effect.scoped,
  Effect.runPromise,
);
