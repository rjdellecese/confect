import type { TestProject } from "vitest/node";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import type * as HttpClient from "effect/http/HttpClient";
import * as String from "effect/String";
import * as Sandbox from "./Sandbox.js";

const staleAfter = Duration.hours(1);

const deleteStaleProjects = Effect.gen(function* () {
  const client = yield* Sandbox.managementClient;
  const teamId = yield* Sandbox.tokenTeamId(client);
  const now = yield* DateTime.now;
  yield* Sandbox.deleteProjects(
    client,
    teamId,
    (project) =>
      String.startsWith(`${Sandbox.projectNamePrefix}-`)(project.name) &&
      DateTime.makeUnsafe(project.createTime).pipe(
        DateTime.distance(now),
        Duration.isGreaterThan(staleAfter),
      ),
  );
});

const deleteRunProjects = (cloudRunId: string) =>
  Effect.gen(function* () {
    const client = yield* Sandbox.managementClient;
    const teamId = yield* Sandbox.tokenTeamId(client);
    yield* Sandbox.deleteProjects(client, teamId, (project) =>
      String.startsWith(`${Sandbox.projectNamePrefix}-${cloudRunId}-`)(
        project.name,
      ),
    );
  });

/**
 * Checks the suite's credentials, deletes projects that an interrupted run left
 * behind, and gives each run its own project name prefix.
 */
export default (project: TestProject) =>
  Effect.gen(function* () {
    yield* deleteStaleProjects;
    const cloudRunId = Sandbox.randomId(6);
    project.provide("cloudRunId", cloudRunId);
    const context = yield* Effect.context<HttpClient.HttpClient>();
    return () => Effect.runPromiseWith(context)(deleteRunProjects(cloudRunId));
  }).pipe(Effect.provide(FetchHttpClient.layer), Effect.runPromise);
