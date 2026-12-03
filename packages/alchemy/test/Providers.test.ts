import { Confect, Convex } from "@confect/alchemy";
import * as Backend from "@confect/alchemy/Backend";
import * as Project from "@confect/alchemy/Project";
import * as Deployment from "@confect/alchemy/Deployment";
import * as DeployKey from "@confect/alchemy/DeployKey";
import * as Code from "@confect/alchemy/Code";
import * as BorrowedEnvironmentVariables from "@confect/alchemy/BorrowedEnvironmentVariables";
import * as Writer from "@confect/alchemy/EnvironmentVariable";
import * as Providers from "@confect/alchemy/Providers";
import * as ConvexFake from "./fixtures/ConvexFake";
import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { noopSession } from "alchemy/Report";
import { Stack } from "alchemy/Stack";
import { inMemoryState } from "alchemy/State";
import type { ResourceState } from "alchemy/State";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as TeamId from "@confect/platform/TeamId";

it.effect(
  "exports native resources and their provider hooks without building a stack",
  () =>
    Effect.gen(function* () {
      for (const [direct, ns] of [
        [Project.Project, Convex.Project],
        [Deployment.Deployment, Convex.Deployment],
        [DeployKey.DeployKey, Convex.DeployKey],
        [Code.Code, Convex.Code],
        [
          BorrowedEnvironmentVariables.BorrowedEnvironmentVariables,
          Convex.BorrowedEnvironmentVariables,
        ],
        [Writer.EnvironmentVariable, Convex.EnvironmentVariable],
      ]) {
        expect(direct).toBe(ns);
      }
      expect(Backend.Backend).toBe(Confect.Backend);
      expect(Backend.ConflictingEnvironmentNames).toBe(
        BorrowedEnvironmentVariables.ConflictingEnvironmentNames,
      );
      expect(Providers.Providers.key).toBe("@confect/alchemy/Providers");
      for (const module of [
        Project,
        Deployment,
        DeployKey,
        Code,
        BorrowedEnvironmentVariables,
        Writer,
      ]) {
        expect(Effect.isEffect(module.provider)).toBe(true);
        expect(Layer.isLayer(module.layer)).toBe(true);
      }
      const fake = ConvexFake.make({ teamId: 7 });
      const notes = [fake.addProject("Notes"), fake.addProject("Notes")];
      const hosting = fake.addDeployment(notes[0].id, { reference: "notes" });
      const writes: Array<unknown> = [];
      fake.on("updateEnvironmentVariables", (proceed, origin, _key, changes) =>
        Effect.sync(() => writes.push([origin, changes])).pipe(
          Effect.andThen(proceed),
        ),
      );
      const ctx = yield* Layer.build(fake.layer);
      const available = yield* Layer.build(
        Providers.providers().pipe(
          Layer.provide(fake.layer),
          Layer.provide(NodeServices.layer),
        ),
      );
      const collection = yield* Effect.provide(Providers.Providers, available);
      expect(collection.get("Convex.Project")).toHaveProperty("read");
      const projects = yield* Effect.provide(Project.provider, ctx);
      const input = { id: "id", fqn: "id", instanceId: "01" };
      const ambiguous = yield* projects
        .read({
          ...input,
          olds: { name: "Notes", teamId: TeamId.TeamId.make(7) },
          output: undefined,
        })
        .pipe(Effect.flip);
      expect(ambiguous).toBeInstanceOf(Project.AmbiguousProject);
      expect(ambiguous).toMatchObject({
        projectName: "Notes",
        projectIds: [notes[0].id, notes[1].id],
        teamId: TeamId.TeamId.make(7),
      });
      const writer = yield* Effect.provide(Writer.provider, ctx);
      const url = `https://${hosting.name}.convex.cloud`;
      const news = {
        deployment: { name: hosting.name, url },
        deployKey: fake.issueKey(hosting.name, "writer").deployKey,
        name: "A",
        value: "red",
      };
      const row: ResourceState = {
        status: "creating",
        resourceType: Writer.EnvironmentVariable.Type,
        instanceId: input.instanceId,
        fqn: input.fqn,
        logicalId: input.id,
        namespace: undefined,
        downstream: [],
        bindings: [],
        providerVersion: 0,
        props: news,
      };
      const rows = { fixture: { test: { id: row } } };
      const lifecycle = yield* Layer.build(
        Layer.mergeAll(
          inMemoryState(rows),
          Layer.succeed(Stack, {
            name: "fixture",
            stage: "test",
            resources: {},
            actions: {},
            bindings: {},
          }),
        ),
      );
      const write = writer.reconcile({
        ...input,
        session: noopSession,
        bindings: [],
        news,
        olds: undefined,
        output: undefined,
      });
      const actual = yield* Effect.provide(write, lifecycle);
      expect(actual).toEqual({ name: "A", url });
      rows.fixture.test.id = { ...row, instanceId: "replacement" };
      const stale = yield* write.pipe(Effect.provide(lifecycle), Effect.flip);
      expect(stale._tag).toBe("RecoveryUnavailable");
      expect(fake.calls).toEqual([
        "streamProjects",
        "updateEnvironmentVariables",
      ]);
      expect(writes).toEqual([[url, { A: "red" }]]);
      const register = yield* Layer.build(
        Writer.layer.pipe(Layer.provide(fake.layer)),
      );
      const registered = yield* Effect.provide(
        Writer.EnvironmentVariable.Provider,
        register,
      );
      expect(registered).toHaveProperty("reconcile");
    }),
);

it.effect("registers every resource without management credentials", () =>
  Effect.gen(function* () {
    const available = yield* Layer.build(
      Providers.providers().pipe(
        Layer.provide(NodeServices.layer),
        Layer.provide(FetchHttpClient.layer),
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({}))),
      ),
    );
    const collection = yield* Effect.provide(Providers.Providers, available);
    for (const resource of [
      Convex.Project,
      Convex.Deployment,
      Convex.DeployKey,
      Convex.Code,
      Convex.EnvironmentVariable,
      Convex.BorrowedEnvironmentVariables,
    ]) {
      const provider = collection.get(resource.Type);
      expect(typeof provider?.reconcile).toBe("function");
      expect(typeof provider?.delete).toBe("function");
    }
  }),
);
