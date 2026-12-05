import * as ManagementClient from "@confect/platform/ManagementClient";
import * as PlatformError from "@confect/platform/PlatformError";
import * as ProjectId from "@confect/platform/ProjectId";
import * as TeamId from "@confect/platform/TeamId";
import * as Config from "effect/Config";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import { inject } from "vitest";
import { Credentials } from "../../src/internal/Credentials.js";
import * as Network from "../fixtures/Network.js";
import { stackFixture } from "../fixtures/StackFixture.js";

declare module "vitest" {
  export interface ProvidedContext {
    readonly cloudRunId: string;
  }
}

/**
 * The services every cloud test runs with: a fetch-backed `HttpClient` and no
 * loggers, so the stack engine's progress events stay out of the output.
 */
export const layer = Layer.mergeAll(FetchHttpClient.layer, Logger.layer([]));

/**
 * The start of every project name that the cloud suite chooses. The global
 * setup deletes leftover projects with this prefix.
 */
export const projectNamePrefix = "confect-alchemy-test";

/**
 * Eight random hexadecimal characters that keep names from colliding across
 * tests and runs.
 */
export const randomId = () => String.slice(0, 8)(SecureRandom.uuidV4Unsafe());

/**
 * The cloud suite's credentials, read from `CONVEX_ACCESS_TOKEN` and
 * `CONVEX_TEAM_ID`.
 */
export const credentials = Effect.all(
  {
    accessToken: Config.Redacted("CONVEX_ACCESS_TOKEN"),
    teamId: Config.schema(TeamId.TeamId, "CONVEX_TEAM_ID"),
  },
  { concurrency: 1 },
);

const CreatedProject = Schema.Struct({ projectId: ProjectId.ProjectId });

const ProjectCreation = Schema.fromJsonString(
  Schema.Struct({ projectName: Schema.String }),
);

/**
 * The projects created through a sandbox. A project whose create response was
 * lost has no known ID, so the sandbox also remembers every requested name.
 */
interface CreatedProjects {
  readonly ids: Set<ProjectId.ProjectId>;
  readonly requestedNames: Set<string>;
}

const requestedProjectName = (request: HttpClientRequest.HttpClientRequest) =>
  request.body._tag === "Uint8Array"
    ? Schema.decodeOption(ProjectCreation)(
        new TextDecoder().decode(request.body.body),
      ).pipe(Option.map((projectCreation) => projectCreation.projectName))
    : Option.none();

/**
 * Records the name and, once Convex answers, the ID of every project created
 * through `httpClient`.
 */
const trackCreatedProjects = (
  httpClient: HttpClient.HttpClient,
  createdProjects: CreatedProjects,
) =>
  HttpClient.transform(httpClient, (response, request) =>
    Option.contains(Network.identifyOperation(request), "createProject")
      ? Effect.sync(() =>
          Option.map(requestedProjectName(request), (projectName) =>
            createdProjects.requestedNames.add(projectName),
          ),
        ).pipe(
          Effect.andThen(response),
          Effect.tap((projectResponse) =>
            projectResponse.json.pipe(
              Effect.flatMap(Schema.decodeUnknownEffect(CreatedProject)),
              Effect.map(({ projectId }) => createdProjects.ids.add(projectId)),
              Effect.ignore,
            ),
          ),
        )
      : response,
  );

/**
 * Deletes a project, treating one that no longer exists as deleted.
 */
export const deleteProject = (
  managementClient: ManagementClient.Service,
  projectId: ProjectId.ProjectId,
) =>
  managementClient
    .deleteProject(projectId)
    .pipe(Effect.catchTag("NotFound", () => Effect.void));

/**
 * Deletes every project of the team whose name starts with `namePrefix`.
 */
export const deleteProjectsNamed = (
  managementClient: ManagementClient.Service,
  teamId: TeamId.TeamId,
  namePrefix: string,
) =>
  managementClient.streamProjects(teamId).pipe(
    Stream.filter((project) => String.startsWith(namePrefix)(project.name)),
    Stream.runForEach((project) => deleteProject(managementClient, project.id)),
  );

/**
 * A test's isolated view of the Convex team in `CONVEX_TEAM_ID`, reached
 * through the `HttpClient` in context. Every project that the test creates,
 * through a stack or out of band, is deleted when the test's scope closes.
 */
export const sandbox = Effect.gen(function* () {
  const { accessToken, teamId } = yield* credentials;
  const namePrefix = `${projectNamePrefix}-${inject("cloudRunId")}-${randomId()}`;
  const createdProjects: CreatedProjects = {
    ids: new Set(),
    requestedNames: new Set(),
  };
  const network = Network.make();
  const httpClient = yield* HttpClient.HttpClient;
  const managementClient = yield* ManagementClient.make(accessToken).pipe(
    Effect.provideService(
      HttpClient.HttpClient,
      trackCreatedProjects(httpClient, createdProjects),
    ),
  );
  yield* Effect.addFinalizer(() =>
    Effect.forEach(
      createdProjects.ids,
      (projectId) => deleteProject(managementClient, projectId),
      { concurrency: 1, discard: true },
    ).pipe(
      Effect.andThen(
        managementClient.streamProjects(teamId).pipe(
          Stream.filter(
            (project) =>
              String.startsWith(namePrefix)(project.name) ||
              createdProjects.requestedNames.has(project.name),
          ),
          Stream.runForEach((project) =>
            deleteProject(managementClient, project.id),
          ),
        ),
      ),
      Effect.retry({
        while: (cleanupFailure) =>
          PlatformError.InternalServerError.is(cleanupFailure),
        times: 3,
        schedule: Schedule.spaced("1 second"),
      }),
      Effect.orDie,
    ),
  );
  const stackHttpClient = Layer.succeed(
    HttpClient.HttpClient,
    trackCreatedProjects(network.intercept(httpClient), createdProjects),
  );
  const accessTokenConfig = {
    CONVEX_ACCESS_TOKEN: Redacted.value(accessToken),
  };
  return {
    teamId,
    network,
    /**
     * The services a provider needs when a test calls its lifecycle methods
     * directly: `network` and credentials holding the suite's access token.
     */
    layer: Layer.mergeAll(
      stackHttpClient,
      Layer.succeed(Credentials, Effect.succeed({ accessToken })),
    ),
    /**
     * A management client for changes and checks outside the stack. Its
     * requests bypass `network`.
     */
    managementClient,
    /**
     * A project name unique to this test.
     */
    projectName: (label: string) => `${namePrefix}-${label}`,
    /**
     * A stack fixture that reaches Convex through `network` with the suite's
     * access token.
     */
    stackFixture: (
      options: Omit<
        NonNullable<Parameters<typeof stackFixture>[0]>,
        "httpClient"
      > = {},
    ) =>
      stackFixture({
        ...options,
        httpClient: stackHttpClient,
        config: { ...accessTokenConfig, ...options.config },
      }),
  };
});
