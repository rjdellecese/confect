import * as Confect from "@confect/alchemy/Confect";
import { expect, layer } from "@effect/vitest";
import { inMemoryState } from "alchemy/State";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { FileSystem } from "effect/FileSystem";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import { Path } from "effect/Path";
import * as Functions from "@confect/alchemy/Functions";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as App from "../fixtures/App.js";
import { renderStackFailure } from "../fixtures/StackFixture.js";
import * as LocalStack from "./LocalStack.js";

// A `confect/dependencies.ts` whose functions use bindings that the stack's
// functions do not declare.
const undeclaredDependencies = `import { Bindings } from "@confect/alchemy";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import { settings } from "./Settings";
import type { AppFunctions } from "./stack";

class Audit extends Context.Service<Audit, string>()("Audit") {}

const audit = Bindings.make("Audit", Layer.succeed(Audit, "audit"));

export default Bindings.runtime<typeof AppFunctions>()(settings, audit);
`;

// A `confect/stack.ts` whose functions declare no bindings, while the
// application's functions still use `settings`.
const undeclaringStack = `import * as Functions from "@confect/alchemy/Functions";

export const AppFunctions = Functions.make();
`;

// The end of an implementation that passes codegen and the type check, which
// both load it in Node, and that Convex refuses when it loads the pushed module
// in its own runtime.
const unpushable = `
if (
  (globalThis as { process?: { versions?: { node?: string } } }).process
    ?.versions?.node === undefined
) {
  throw new Error("These functions cannot be pushed");
}
`;

layer(LocalStack.layer, { excludeTestServices: true })(
  "Functions.make on a self-hosted backend",
  (it) => {
    it.effect(
      "deploys functions that read their bindings in a query, a mutation, an action, and a Node action, and leaves them and their variables as they were when a later deploy fails its type check or its push",
      () =>
        Effect.gen(function* () {
          const sandbox = yield* LocalStack.sandbox;
          const services = yield* Layer.build(NodeServices.layer);
          const fileSystem = Context.get(services, FileSystem);
          const path = Context.get(services, Path);
          const directory = yield* App.makeProject.pipe(
            Effect.provide(services),
          );
          const original = (...segments: ReadonlyArray<string>) =>
            path.join(import.meta.dirname, "../fixtures/app", ...segments);
          const copied = (...segments: ReadonlyArray<string>) =>
            path.join(directory, ...segments);
          const log: Array<string> = [];
          const fixtureState = inMemoryState({});
          const deployed = (
            region: string,
            appFunctions: Functions.Functions<string, never> = App.AppFunctions,
          ) =>
            Effect.sync(() => {
              log.length = 0;
            }).pipe(
              Effect.andThen(
                sandbox
                  .stackFixture({
                    config: { SETTINGS_REGION: region },
                    spawn: sandbox.runCommands(log),
                    state: fixtureState,
                  })
                  .deploy(
                    appFunctions("Functions", {
                      ...sandbox.target,
                      cwd: directory,
                    }).pipe(Effect.asVoid),
                  ),
              ),
            );
          const deploymentVariables =
            sandbox.deploymentClient.listEnvironmentVariables.pipe(
              Effect.map(({ environmentVariables }) =>
                Record.map(environmentVariables, Redacted.value),
              ),
            );
          const variableWrites = () =>
            Array.filter(
              sandbox.network.calls,
              (operation) => operation === "updateEnvironmentVariables",
            ).length;
          // The shared backend serves the other suites' fixture project, so
          // the test removes its variables and pushes that project again.
          yield* Effect.addFinalizer(() =>
            sandbox
              .stackFixture({
                spawn: sandbox.runCommands([]),
                state: fixtureState,
              })
              .deploy(
                Confect.Backend("Restored", {
                  ...sandbox.target,
                  cwd: sandbox.fixturesDirectory,
                }).pipe(Effect.asVoid),
              )
              .pipe(Effect.orDie),
          );

          yield* deployed("eu-west-1");
          expect(log).toEqual(["prepare", "typecheck", "deploy"]);
          const first = { ...App.boundSettings, region: "eu-west-1" };
          const firstRead = yield* App.readSettings(sandbox.url);
          expect(firstRead).toEqual({
            query: first,
            mutation: first,
            action: first,
            nodeAction: first,
          });
          const firstVariables = yield* deploymentVariables;
          expect(firstVariables).toMatchObject({
            SETTINGS_GREETING: App.boundSettings.greeting,
            CONFECT_ALCHEMY_DECLARED_BINDINGS: '["Settings"]',
          });
          const firstWrites = variableWrites();

          // The stack stops declaring the binding that the functions use.
          yield* fileSystem.writeFileString(
            copied("confect", "stack.ts"),
            undeclaringStack,
          );
          const undeclared = yield* renderStackFailure(
            deployed("us-east-1", Functions.make()),
          );
          expect(undeclared).toContain("TypeCheckFailedError");
          expect(undeclared).toContain("confect/dependencies.ts");
          expect(log).toEqual(["prepare", "typecheck"]);
          yield* fileSystem.copyFile(
            original("confect", "stack.ts"),
            copied("confect", "stack.ts"),
          );

          // The functions use a binding that the stack never declared.
          yield* fileSystem.writeFileString(
            copied("confect", "dependencies.ts"),
            undeclaredDependencies,
          );
          const refused = yield* renderStackFailure(deployed("us-east-1"));
          expect(refused).toContain("TypeCheckFailedError");
          expect(refused).toContain("TS2554");
          expect(refused).toContain("confect/dependencies.ts");
          expect(log).toEqual(["prepare", "typecheck"]);
          yield* fileSystem.copyFile(
            original("confect", "dependencies.ts"),
            copied("confect", "dependencies.ts"),
          );

          // The functions cannot be checked.
          yield* fileSystem.remove(copied("convex", "tsconfig.json"));
          const unchecked = yield* renderStackFailure(deployed("us-east-1"));
          expect(unchecked).toContain("TypeCheckFailedError");
          expect(unchecked).toContain("convex/tsconfig.json");
          expect(log).toEqual(["prepare", "typecheck"]);
          yield* fileSystem.copyFile(
            original("convex", "tsconfig.json"),
            copied("convex", "tsconfig.json"),
          );

          expect(variableWrites()).toBe(firstWrites);
          const afterChecks = yield* App.readSettings(sandbox.url);
          expect(afterChecks).toEqual(firstRead);
          const variablesAfterChecks = yield* deploymentVariables;
          expect(variablesAfterChecks).toEqual(firstVariables);

          // The functions pass the check and Convex refuses the push, after the
          // deploy has set the changed Config value.
          const implementation = yield* fileSystem.readFileString(
            original("confect", "groups", "bound.impl.ts"),
          );
          yield* fileSystem.writeFileString(
            copied("confect", "groups", "bound.impl.ts"),
            `${implementation}${unpushable}`,
          );
          const unpushed = yield* renderStackFailure(deployed("us-east-1"));
          expect(unpushed).toContain("The deploy command exited with status");
          expect(unpushed).toContain("These functions cannot be pushed");
          expect(unpushed).not.toContain("TypeCheckFailedError");
          expect(unpushed).not.toContain("EnvironmentRestoreFailure");
          expect(log).toEqual(["prepare", "typecheck", "deploy"]);
          expect(variableWrites()).toBe(firstWrites + 2);
          const afterPush = yield* App.readSettings(sandbox.url);
          expect(afterPush).toEqual(firstRead);
          const variablesAfterPush = yield* deploymentVariables;
          expect(variablesAfterPush).toEqual(firstVariables);
          yield* fileSystem.writeFileString(
            copied("confect", "groups", "bound.impl.ts"),
            implementation,
          );

          yield* deployed("us-east-1");
          const second = { ...App.boundSettings, region: "us-east-1" };
          const secondRead = yield* App.readSettings(sandbox.url);
          expect(secondRead).toEqual({
            query: second,
            mutation: second,
            action: second,
            nodeAction: second,
          });
        }),
      600_000,
    );
  },
);
