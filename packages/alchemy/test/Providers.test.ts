import * as Confect from "@confect/alchemy/Confect";
import * as Convex from "@confect/alchemy/Convex";
import * as Backend from "@confect/alchemy/Backend";
import * as Project from "@confect/alchemy/Project";
import * as Deployment from "@confect/alchemy/Deployment";
import * as DeployKey from "@confect/alchemy/DeployKey";
import * as Code from "@confect/alchemy/Code";
import * as Writer from "@confect/alchemy/EnvironmentVariable";
import * as Providers from "@confect/alchemy/Providers";
import { CONVEX_AUTH_PROVIDER_NAME } from "../src/AuthProvider";
import { Credentials } from "../src/internal/Credentials";
import { stackContext } from "./fixtures/StackContext";
import { expect, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { AuthProviders } from "alchemy/Auth/AuthProvider";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";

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
      expect(Confect.backendDeployKeyActions).toEqual([
        "deployment:deploy",
        "deployment:env:write",
      ]);
      expect(Providers.Providers.key).toBe("@confect/alchemy/Providers");
      for (const [moduleProvider, convexNamespaceProvider] of [
        [Project.ProjectProvider, Convex.ProjectProvider],
        [Deployment.DeploymentProvider, Convex.DeploymentProvider],
        [DeployKey.DeployKeyProvider, Convex.DeployKeyProvider],
        [Code.CodeProvider, Convex.CodeProvider],
        [
          Writer.EnvironmentVariableProvider,
          Convex.EnvironmentVariableProvider,
        ],
      ] as const) {
        expect(moduleProvider).toBe(convexNamespaceProvider);
        expect(Layer.isLayer(moduleProvider())).toBe(true);
      }
      const register = yield* Layer.build(
        Writer.EnvironmentVariableProvider().pipe(
          Layer.provide(FetchHttpClient.layer),
          Layer.provide(
            Layer.succeed(Credentials, {
              accessToken: Effect.die("No credentials in test"),
              managementClient: Effect.die("No credentials in test"),
              tokenDetails: Effect.die("No credentials in test"),
            }),
          ),
        ),
      );
      const registered = yield* Effect.provide(
        Writer.EnvironmentVariable.Provider,
        register,
      );
      expect(registered).toHaveProperty("reconcile");
    }).pipe(Effect.provide(stackContext)),
);

it.effect(
  "registers every resource and the Convex auth provider without management credentials",
  () =>
    Effect.gen(function* () {
      const authProviders: AuthProviders["Service"] = {};
      const available = yield* Layer.build(
        Providers.providers().pipe(
          Layer.provide(NodeServices.layer),
          Layer.provide(Digest.layerWebCrypto),
          Layer.provide(SecureRandom.layerWebCrypto),
          Layer.provide(FetchHttpClient.layer),
          Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({}))),
          Layer.provide(Layer.succeed(AuthProviders, authProviders)),
        ),
      );
      expect(Record.keys(authProviders)).toEqual([CONVEX_AUTH_PROVIDER_NAME]);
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
