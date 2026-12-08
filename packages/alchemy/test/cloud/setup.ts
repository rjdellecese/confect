import type { TestProject } from "vitest/node";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import type * as HttpClient from "effect/http/HttpClient";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import {
  deleteProject,
  deleteProjectsNamed,
  managementClient,
  projectNamePrefix,
  randomId,
  tokenTeamId,
} from "./OutOfBand.js";

const staleAfter = Duration.hours(1);

/**
 * Whether the access token's team holds nothing but this suite's projects.
 *
 * A test that lets a provider generate a project's name gets one that starts
 * with the test's own title, which nothing tells apart from a real project. An
 * interrupted run can leave such a project behind, and only on a dedicated team
 * is it safe to delete a project for being old.
 */
const teamIsDedicated = Config.Boolean(
  "ALCHEMY_TEST_CONVEX_TEAM_DEDICATED",
).pipe(Config.withDefault(false));

const deleteStaleProjects = Effect.gen(function* () {
  const outOfBandManagementClient = yield* managementClient;
  const teamId = yield* tokenTeamId(outOfBandManagementClient);
  const deleteEveryStaleProject = yield* teamIsDedicated;
  const now = yield* DateTime.now;
  yield* outOfBandManagementClient.streamProjects(teamId).pipe(
    Stream.filter(
      (staleProject) =>
        (deleteEveryStaleProject ||
          String.startsWith(`${projectNamePrefix}-`)(staleProject.name)) &&
        DateTime.makeUnsafe(staleProject.createTime).pipe(
          DateTime.distance(now),
          Duration.isGreaterThan(staleAfter),
        ),
    ),
    Stream.runForEach((staleProject) =>
      deleteProject(outOfBandManagementClient, staleProject.id),
    ),
  );
});

const deleteRunProjects = (cloudRunId: string) =>
  Effect.gen(function* () {
    const outOfBandManagementClient = yield* managementClient;
    const teamId = yield* tokenTeamId(outOfBandManagementClient);
    yield* deleteProjectsNamed(
      outOfBandManagementClient,
      teamId,
      `${projectNamePrefix}-${cloudRunId}-`,
    );
  });

/**
 * Checks the suite's credentials, deletes projects that an interrupted run left
 * behind, and gives each run its own project name prefix.
 */
export default (project: TestProject) =>
  Effect.gen(function* () {
    yield* deleteStaleProjects;
    const cloudRunId = randomId(6);
    project.provide("cloudRunId", cloudRunId);
    const context = yield* Effect.context<HttpClient.HttpClient>();
    return () => Effect.runPromiseWith(context)(deleteRunProjects(cloudRunId));
  }).pipe(Effect.provide(FetchHttpClient.layer), Effect.runPromise);
