import type { TestProject } from "vitest/node";
import * as ManagementClient from "@confect/platform/ManagementClient";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import type * as HttpClient from "effect/http/HttpClient";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import {
  credentials,
  deleteProject,
  deleteProjectsNamed,
  projectNamePrefix,
  randomId,
} from "./Cloud.js";

const staleAfter = Duration.hours(1);

const deleteStaleProjects = Effect.gen(function* () {
  const { accessToken, teamId } = yield* credentials;
  const managementClient = yield* ManagementClient.make(accessToken);
  const now = yield* DateTime.now;
  yield* managementClient.streamProjects(teamId).pipe(
    Stream.filter(
      (staleProject) =>
        String.startsWith(`${projectNamePrefix}-`)(staleProject.name) &&
        Duration.isGreaterThan(
          DateTime.distance(DateTime.makeUnsafe(staleProject.createTime), now),
          staleAfter,
        ),
    ),
    Stream.runForEach((staleProject) =>
      deleteProject(managementClient, staleProject.id),
    ),
  );
});

const deleteRunProjects = (cloudRunId: string) =>
  Effect.gen(function* () {
    const { accessToken, teamId } = yield* credentials;
    const managementClient = yield* ManagementClient.make(accessToken);
    yield* deleteProjectsNamed(
      managementClient,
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
    const cloudRunId = randomId();
    project.provide("cloudRunId", cloudRunId);
    const context = yield* Effect.context<HttpClient.HttpClient>();
    return () => Effect.runPromiseWith(context)(deleteRunProjects(cloudRunId));
  }).pipe(Effect.provide(FetchHttpClient.layer), Effect.runPromise);
