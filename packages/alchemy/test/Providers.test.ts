import { Confect, Convex } from "@confect/alchemy";
import * as Backend from "@confect/alchemy/Backend";
import * as Project from "@confect/alchemy/Project";
import * as Deployment from "@confect/alchemy/Deployment";
import * as DeployKey from "@confect/alchemy/DeployKey";
import * as Code from "@confect/alchemy/Code";
import * as Writer from "@confect/alchemy/EnvironmentVariable";
import * as Providers from "@confect/alchemy/Providers";
import { stackContext } from "./fixtures/StackContext";
import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";

it.effect(
  "exports native resources and their provider hooks without building a stack",
  () =>
    Effect.gen(function* () {
      for (const [moduleExport, convexNamespaceExport] of [
        [Project.Project, Convex.Project],
        [Deployment.Deployment, Convex.Deployment],
        [DeployKey.DeployKey, Convex.DeployKey],
        [Code.Code, Convex.Code],
        [Writer.EnvironmentVariable, Convex.EnvironmentVariable],
      ]) {
        expect(moduleExport).toBe(convexNamespaceExport);
      }
      expect(Backend.Backend).toBe(Confect.Backend);
      expect(Backend.ReservedEnvironmentVariableName).toBe(
        Confect.ReservedEnvironmentVariableName,
      );
      expect(Backend.UnresolvedEnvironmentVariableNames).toBe(
        Confect.UnresolvedEnvironmentVariableNames,
      );
      expect(Providers.Providers.key).toBe("@confect/alchemy/Providers");
      for (const module of [Project, Deployment, DeployKey, Code, Writer]) {
        expect(Effect.isEffect(module.provider)).toBe(true);
        expect(Layer.isLayer(module.layer)).toBe(true);
      }
      const register = yield* Layer.build(
        Writer.layer.pipe(Layer.provide(FetchHttpClient.layer)),
      );
      const registered = yield* Effect.provide(
        Writer.EnvironmentVariable.Provider,
        register,
      );
      expect(registered).toHaveProperty("reconcile");
    }).pipe(Effect.provide(stackContext)),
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
    ]) {
      const provider = collection.get(resource.Type);
      expect(typeof provider?.reconcile).toBe("function");
      expect(typeof provider?.delete).toBe("function");
    }
  }).pipe(Effect.provide(stackContext)),
);
