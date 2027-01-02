import * as Confect from "@confect/alchemy";
import { Deployment } from "@confect/deploy";
import type { Artifact } from "@confect/bundle";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, expectTypeOf, test, layer } from "@effect/vitest";
import * as Alchemy from "alchemy";
import * as Namespace from "alchemy/Namespace";
import * as Output from "alchemy/Output";
import * as Resource from "alchemy/Resource";
import * as State from "alchemy/State";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { vi } from "vitest";
import {
  artifact,
  expectPrivate,
  push,
  withCopiedDigest,
} from "./fixtures/Release";

test("keeps receipt fields distinct and carries the checked artifact digest", () => {
  expectTypeOf<Confect.Receipt["digest"]>().toEqualTypeOf<
    Artifact.Artifact["digest"]
  >();
  expectTypeOf<Confect.Receipt["digest"]>().not.toExtend<
    Confect.Receipt["configurationRevision"]
  >();
  expectTypeOf<Confect.Receipt["origin"]>().not.toExtend<
    Confect.Receipt["deploymentId"]
  >();
  expectTypeOf<string>().not.toExtend<Confect.Receipt["origin"]>();
});

const url = "http://127.0.0.1:3210";
const target = { url, adminKey: Redacted.make("synthetic-private-key") };
const deployment = {
  deploymentId: Output.literal(42),
  url: Output.literal(url),
};
const Json = Schema.fromJsonString(Schema.Unknown);

const harness = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const dotAlchemy = yield* fileSystem.makeTempDirectoryScoped();
  const apply = Effect.fnUntraced(function* (
    release: Confect.Release | null,
    identity: Confect.DeploymentIdentity | null,
    fetch: typeof globalThis.fetch,
    configurationRevision = "",
  ) {
    const stack = yield* Alchemy.Stack(
      "Test",
      {
        providers: Confect.providers(),
        state: Alchemy.localState(),
      },
      Effect.gen(function* () {
        if (identity === null) {
          return {};
        }
        const code = yield* release === null
          ? Resource.Resource<Confect.Functions>("Confect.Functions")("Code", {
              deploymentId: Output.map(deployment.deploymentId, (id) =>
                Confect.DeploymentIdentifier(id),
              ),
              origin: Output.map(deployment.url, (origin) =>
                Deployment.Origin.make(origin),
              ),
              configurationRevision: Confect.ConfigurationRevision.make(
                configurationRevision,
              ),
            })
          : Confect.Functions("Code", {
              deployment: identity,
              release,
              configurationRevision,
            });
        expect(Record.keys(code.Props)).toEqual([
          "deploymentId",
          "origin",
          "configurationRevision",
        ]);
        return { digest: code.digest };
      }),
    );
    const result = yield* Effect.gen(function* () {
      const plan = yield* Alchemy.Plan.make(stack);
      const description = Alchemy.Plan.describePlan(plan);
      const planText = yield* Schema.encodeEffect(Json)(description);
      expectPrivate(planText);
      const outcome = yield* Effect.exit(Alchemy.apply(plan));
      if (Exit.isFailure(outcome)) {
        outcome.cause.pipe(Cause.pretty, expectPrivate);
      }
      const state = yield* yield* State.State;
      const row = yield* state.get({
        stack: "Test",
        stage: "test",
        fqn: "Code",
      });
      return { description, outcome, row };
    }).pipe(
      Effect.provide(stack.services),
      Effect.provideService(FetchHttpClient.Fetch, fetch),
      Alchemy.Events.onEvent((event) =>
        Schema.encodeEffect(Json)(event).pipe(
          Effect.map(expectPrivate),
          Effect.orDie,
        ),
      ),
    );
    const files = yield* fileSystem.readDirectory(dotAlchemy, {
      recursive: true,
    });
    if (result.row !== undefined) {
      expect(Array.some(files, String.endsWith("Code.json"))).toBe(true);
    }
    for (const file of files) {
      if (String.endsWith(file, ".json")) {
        const stateText = yield* fileSystem.readFileString(
          `${dotAlchemy}/${file}`,
        );
        expectPrivate(stateText);
      }
    }
    return result;
  });
  return (...args: Parameters<typeof apply>) =>
    apply(...args).pipe(
      Effect.provideService(Alchemy.Stage, "test"),
      Effect.provideService(Alchemy.AlchemyContext, {
        dotAlchemy,
        dev: false,
        adopt: false,
      }),
    );
});

layer(NodeServices.layer)("Alchemy lifecycle", (it) => {
  it.effect(
    "supports extending the known-target declaration and reading its target",
    () =>
      Effect.gen(function* () {
        interface Options extends Confect.FunctionsDeclaration {
          readonly label: string;
        }
        const options: Options = {
          deployment,
          release: { artifact: yield* artifact(1), target },
          label: "Code",
        };
        expect(options.release.target).toBe(target);
      }),
  );

  it.effect.each([
    { composition: "direct", providers: Confect.providers() },
    {
      composition: "merged",
      providers: Layer.merge(Confect.providers(), Layer.empty),
    },
  ])(
    "isolates releases when the parent provides a $composition layer",
    ({ providers }) =>
      Effect.gen(function* () {
        const parent = yield* Layer.build(providers);
        const state = Alchemy.inMemoryState();
        const firstRelease = { target, artifact: yield* artifact(1) };
        const nextRelease = { target, artifact: yield* artifact(2) };
        const rotated = {
          ...nextRelease,
          target: { url, adminKey: Redacted.make("synthetic-private-rotated") },
        };
        const compile = (release: Confect.Release) =>
          Alchemy.Stack(
            "Reused",
            { providers, state },
            Effect.gen(function* () {
              const code = yield* Confect.Functions("Code", {
                deployment,
                release,
              });
              return { digest: code.digest };
            }),
          ).pipe(
            Effect.provideService(Alchemy.Stage, "test"),
            Effect.provide(parent),
          );
        const first = yield* compile(firstRelease);
        const plan = (stack: typeof first, force = false) =>
          Alchemy.Plan.make(stack, { force }).pipe(
            Effect.provide(stack.services),
          );
        const firstPlan = yield* plan(first);
        const next = yield* compile(nextRelease);
        const apply = Effect.fnUntraced(function* (
          stack: typeof first,
          deploymentPlan: typeof firstPlan,
          expected: Confect.Release,
          action: "create" | "update" | "noop",
        ) {
          const description = Alchemy.Plan.describePlan(deploymentPlan);
          const planText = yield* Schema.encodeEffect(Json)(description);
          expectPrivate(planText);
          expect(description.resources).toMatchObject([{ action }]);
          const fetch = push();
          const result = yield* Alchemy.apply(deploymentPlan).pipe(
            Effect.provide(stack.services),
            Effect.provideService(FetchHttpClient.Fetch, fetch),
          );
          expect(result.digest).toBe(expected.artifact.digest);
          expect(fetch).toHaveBeenCalledTimes(action === "noop" ? 0 : 3);
          if (action !== "noop") {
            const bytes = fetch.mock.calls[0]?.[1]?.body;
            const sentExpectedKey =
              Schema.is(Schema.Uint8Array)(bytes) &&
              String.includes(
                new TextDecoder().decode(bytes),
                Redacted.value(expected.target.adminKey),
              );
            expect(sentExpectedKey).toBe(true);
          }
        });
        yield* apply(first, firstPlan, firstRelease, "create");
        const nextPlan = yield* plan(next);
        const rotatedStack = yield* compile(rotated);
        yield* apply(next, nextPlan, nextRelease, "update");
        const rotationPlan = yield* plan(rotatedStack);
        yield* apply(rotatedStack, rotationPlan, rotated, "noop");
        const forced = yield* plan(rotatedStack, true);
        yield* apply(rotatedStack, forced, rotated, "update");
      }),
  );

  it.effect(
    "shares one computed revision across separate Functions modules",
    () =>
      Effect.gen(function* () {
        const other = yield* Effect.promise(() =>
          vi.importActual<typeof Confect>("../src/Functions.ts?second"),
        );
        expect(other.Functions).not.toBe(Confect.Functions);
        const release = { target, artifact: yield* artifact(1) };
        const declaration = {
          deployment,
          release,
          configurationRevision: Output.literal("v1"),
        };
        yield* Alchemy.Stack(
          "SharedRevision",
          { providers: Confect.providers(), state: Alchemy.inMemoryState() },
          Effect.gen(function* () {
            const first = yield* Confect.Functions("Code", declaration);
            const second = yield* other.Functions("Code", declaration);
            expect(second).toBe(first);
          }),
        ).pipe(Effect.provideService(Alchemy.Stage, "test"));
      }),
  );

  it.effect("reuses a stored revision across declarations", () =>
    Effect.gen(function* () {
      const release = { target, artifact: yield* artifact(1) };
      const declare = (
        id: string,
        configurationRevision: string | Output.Output<string, never>,
      ) =>
        Confect.Functions(id, { deployment, release, configurationRevision });
      yield* Alchemy.Stack(
        "StoredRevision",
        { providers: Confect.providers(), state: Alchemy.inMemoryState() },
        Effect.gen(function* () {
          const first = yield* declare("A", Output.literal("v1"));
          const stored = first.Props.configurationRevision;
          const second = yield* declare("B", stored);
          yield* declare("B", Output.literal("v1"));
          yield* declare("A", second.Props.configurationRevision);
        }),
      ).pipe(Effect.provideService(Alchemy.Stage, "test"));
    }),
  );

  it.effect(
    "accepts a reused revision expression but not two different computations",
    () =>
      Effect.gen(function* () {
        const release = { target, artifact: yield* artifact(1) };
        const compile = (
          ...revisions: ReadonlyArray<Output.Output<string, never>>
        ) =>
          Alchemy.Stack(
            "Revisions",
            { providers: Confect.providers(), state: Alchemy.inMemoryState() },
            Effect.forEach(
              revisions,
              (configurationRevision) =>
                Confect.Functions("Code", {
                  deployment,
                  release,
                  configurationRevision,
                }),
              { concurrency: 1, discard: true },
            ),
          ).pipe(Effect.provideService(Alchemy.Stage, "test"));
        const revision = Output.literal("v1");
        const compute = () => Output.map(revision, (value) => value);
        const shared = compute();
        yield* compile(shared, shared);
        yield* compile(revision, Output.literal("v1"));
        const result = yield* Effect.exit(compile(shared, compute()));
        expect(Exit.isFailure(result)).toBe(true);
        if (Exit.isFailure(result)) {
          expect(Cause.pretty(result.cause)).toContain(
            "Multiple Confect releases claimed Code",
          );
        }
      }),
  );

  it.effect(
    "rejects conflicting deployment identities in either declaration order",
    () =>
      Effect.gen(function* () {
        const other = yield* Effect.promise(() =>
          vi.importActual<typeof Confect>("../src/Functions.ts?second"),
        );
        const release = { target, artifact: yield* artifact(1) };
        const compile = (
          first: Confect.DeploymentIdentity,
          second: Confect.DeploymentIdentity,
        ) =>
          Alchemy.Stack(
            "DeploymentIdentity",
            { providers: Confect.providers(), state: Alchemy.inMemoryState() },
            Effect.gen(function* () {
              const code = yield* Confect.Functions("Code", {
                deployment: first,
                release,
              });
              const repeated = yield* other.Functions("Code", {
                deployment: second,
                release,
              });
              expect(repeated).toBe(code);
            }),
          ).pipe(Effect.provideService(Alchemy.Stage, "test"));
        const identity = { deploymentId: 42, url };
        const resolveUrl = vi.fn<() => string>(() => url);
        const computeUrl = () => Output.fromEffect(Effect.sync(resolveUrl));
        const computed = {
          deploymentId: Output.map(deployment.deploymentId, (id) => id),
          url: computeUrl(),
        };
        yield* compile(identity, { ...identity, url: `${url}/` });
        yield* compile(deployment, {
          deploymentId: Output.literal(42),
          url: Output.literal(`${url}/`),
        });
        yield* compile(computed, computed);
        for (const [first, second] of [
          [identity, { ...identity, deploymentId: 43 }],
          [identity, { ...identity, deploymentId: "42" }],
          [identity, { ...identity, url: "http://127.0.0.1:3220" }],
          [
            { ...identity, url: `${url}/synthetic-private-key` },
            { ...identity, url: `${url}/other` },
          ],
          [identity, deployment],
          [deployment, { ...deployment, deploymentId: Output.literal("42") }],
          [
            deployment,
            { ...deployment, url: Output.literal("http://127.0.0.1:3220") },
          ],
          [computed, { ...computed, url: computeUrl() }],
          [
            computed,
            {
              ...computed,
              deploymentId: Output.map(deployment.deploymentId, (id) => id),
            },
          ],
        ] as const) {
          for (const declarations of [
            compile(first, second),
            compile(second, first),
          ]) {
            const result = yield* Effect.exit(declarations);
            expect(Exit.isFailure(result)).toBe(true);
            if (Exit.isFailure(result)) {
              result.cause.pipe(Cause.pretty, expectPrivate);
              expect(
                Confect.ConflictingReleaseError.is(Cause.squash(result.cause)),
              ).toBe(true);
            }
          }
        }
        expect(resolveUrl).not.toHaveBeenCalled();
      }),
  );

  it.effect("distinguishes deployment outputs by resource and property", () =>
    Effect.gen(function* () {
      const release = { target, artifact: yield* artifact(1) };
      yield* Alchemy.Stack(
        "DeploymentOutputs",
        { providers: Confect.providers(), state: Alchemy.inMemoryState() },
        Effect.gen(function* () {
          const first = yield* Confect.Functions("First", {
            deployment,
            release,
          });
          const second = yield* Confect.Functions("Second", {
            deployment,
            release,
          });
          const declare = (source: Confect.Functions) => ({
            deployment: {
              deploymentId: source.deploymentId,
              url: source.origin,
            },
            release,
          });
          const code = yield* Confect.Functions("Code", declare(first));
          const repeated = yield* Confect.Functions("Code", declare(first));
          expect(repeated).toBe(code);
          for (const conflict of [
            declare(second),
            {
              deployment: {
                deploymentId: first.deploymentId,
                url: first.configurationRevision,
              },
              release,
            },
          ]) {
            const result = yield* Effect.exit(
              Confect.Functions("Code", conflict),
            );
            expect(Exit.isFailure(result)).toBe(true);
          }
        }),
      ).pipe(Effect.provideService(Alchemy.Stage, "test"));
    }),
  );

  it.effect(
    "isolates stack builds and rejects conflicting releases for one qualified name",
    () =>
      Effect.gen(function* () {
        const firstArtifact = yield* artifact(1);
        const secondArtifact = yield* artifact(2);
        const firstRelease = { target, artifact: firstArtifact };
        const secondRelease = { target, artifact: secondArtifact };
        const providers = Confect.providers();
        const compile = (...releases: ReadonlyArray<Confect.Release>) =>
          Alchemy.Stack(
            "Independent",
            { providers, state: Alchemy.inMemoryState() },
            Effect.gen(function* () {
              const resources = yield* Effect.forEach(
                releases,
                (release) => Confect.Functions("Code", { deployment, release }),
                { concurrency: 1 },
              );
              return { digest: resources[0].digest };
            }),
          ).pipe(Effect.provideService(Alchemy.Stage, "test"));
        const first = yield* compile(firstRelease, {
          target: { url, adminKey: Redacted.make("synthetic-private-key") },
          artifact: yield* artifact(1),
        });
        const second = yield* compile(secondRelease);
        const apply = (stack: typeof first, fetch: typeof globalThis.fetch) =>
          Alchemy.Plan.make(stack).pipe(
            Effect.flatMap(Alchemy.apply),
            Effect.provide(stack.services),
            Effect.provideService(FetchHttpClient.Fetch, fetch),
          );
        for (const other of [
          secondRelease,
          {
            ...firstRelease,
            target: { ...target, url: "http://127.0.0.1:3220" },
          },
          {
            ...firstRelease,
            target: { url, adminKey: Redacted.make("synthetic-private-other") },
          },
        ]) {
          const rejected = push();
          const failed = yield* compile(firstRelease, other, firstRelease).pipe(
            Effect.flatMap((conflict) => apply(conflict, rejected)),
            Effect.exit,
          );
          expect(Exit.isFailure(failed)).toBe(true);
          if (Exit.isFailure(failed)) {
            const diagnostic = Cause.pretty(failed.cause);
            expectPrivate(diagnostic);
            expect(diagnostic).toContain(
              "Multiple Confect releases claimed Code",
            );
          }
          expect(rejected).not.toHaveBeenCalled();
        }
        const pushedFirst = yield* apply(first, push());
        const pushedSecond = yield* apply(second, push());
        expect(pushedFirst.digest).toBe(firstArtifact.digest);
        expect(pushedSecond.digest).toBe(secondArtifact.digest);
      }),
  );

  it.effect(
    "preserves a dependent deployment when its upstream digest stays stable",
    () =>
      Effect.gen(function* () {
        const state = Alchemy.inMemoryState();
        const initial = yield* artifact(1);
        const changed = yield* artifact(2);
        const downstream = { deploymentId: 43, url: "http://127.0.0.1:3220" };
        const deploy = Effect.fnUntraced(function* (
          upstreamArtifact: Artifact.Artifact,
          revision: string,
          force = false,
        ) {
          const upstreamFetch = push();
          const downstreamFetch = push();
          const routePush = vi
            .fn<typeof globalThis.fetch>()
            .mockImplementation((endpoint, init) =>
              String.startsWith(globalThis.String(endpoint), `${url}/`)
                ? upstreamFetch(endpoint, init)
                : downstreamFetch(endpoint, init),
            );
          const stack = yield* Alchemy.Stack(
            "Dependent",
            {
              state,
              providers: Confect.providers(),
            },
            Effect.gen(function* () {
              const upstream = yield* Namespace.push(
                "Upstream",
                Confect.Functions("Code", {
                  deployment,
                  release: { artifact: upstreamArtifact, target },
                  configurationRevision: revision,
                }),
              );
              const dependent = yield* Confect.Functions("Code", {
                deployment: {
                  deploymentId: Output.map(
                    upstream.deploymentId,
                    () => downstream.deploymentId,
                  ),
                  url: Output.map(upstream.origin, () => downstream.url),
                },
                release: {
                  artifact: initial,
                  target: { ...target, url: downstream.url },
                },
                configurationRevision: upstream.digest,
              }).pipe(Namespace.push("Nested"), Namespace.push("Downstream"));
              expect(upstream.FQN).toBe("Upstream/Code");
              expect(dependent.FQN).toBe("Downstream/Nested/Code");
              return { revision: dependent.configurationRevision };
            }),
          ).pipe(Effect.provideService(Alchemy.Stage, "test"));
          const result = yield* Alchemy.Plan.make(stack, { force }).pipe(
            Effect.flatMap(Alchemy.apply),
            Effect.provide(stack.services),
            Effect.provideService(FetchHttpClient.Fetch, routePush),
          );
          expect(result).toEqual({ revision: upstreamArtifact.digest });
          return [
            upstreamFetch.mock.calls.length,
            downstreamFetch.mock.calls.length,
          ];
        });
        const created = yield* deploy(initial, "1");
        expect(created).toEqual([3, 3]);
        const revised = yield* deploy(initial, "2");
        expect(revised).toEqual([3, 0]);
        const forced = yield* deploy(initial, "2", true);
        expect(forced).toEqual([3, 3]);
        const updated = yield* deploy(changed, "2");
        expect(updated).toEqual([3, 3]);
      }),
  );

  it.effect("reapplies the previous receipt after an ambiguous update", () =>
    Effect.gen(function* () {
      const apply = yield* harness;
      const first = { target, artifact: yield* artifact(1) };
      const second = { target, artifact: yield* artifact(2) };
      const created = yield* apply(first, deployment, push());
      expect(Exit.isSuccess(created.outcome)).toBe(true);
      const lostReply = push(Response.json({}));
      const failed = yield* apply(second, deployment, lostReply);
      expect(lostReply.mock.calls).toHaveLength(3);
      expect(Exit.isFailure(failed.outcome)).toBe(true);
      expect(failed.row).toMatchObject({
        status: "updating",
        attr: { digest: first.artifact.digest },
      });
      const restoredPush = push();
      const restored = yield* apply(first, deployment, restoredPush);
      expect(restoredPush.mock.calls).toHaveLength(3);
      expect(restored.row).toMatchObject({
        status: "updated",
        attr: { digest: first.artifact.digest },
      });
    }),
  );

  it.effect(
    "pushes only changed releases and forgets removed resources without another request",
    () =>
      Effect.gen(function* () {
        const apply = yield* harness;
        const first = yield* artifact(1);
        const second = yield* artifact(2);
        const release = { target, artifact: first };
        const changedTarget = { ...target, url: "http://127.0.0.1:3220" };
        const changedDeployment = { ...deployment, url: changedTarget.url };
        const replacedDeployment = { ...changedDeployment, deploymentId: 43 };
        const moved = { target: changedTarget, artifact: first };
        const cases = [
          [release, deployment, "", "create"],
          [
            {
              ...release,
              target: {
                url: `${url}/`,
                adminKey: Redacted.make("synthetic-private-rotated"),
              },
            },
            deployment,
            "",
            "noop",
          ],
          [moved, changedDeployment, "", "update"],
          [moved, replacedDeployment, "", "update"],
          [moved, replacedDeployment, "2", "update"],
          [{ ...moved, artifact: second }, replacedDeployment, "2", "update"],
        ] as const;
        for (const [desired, identity, revision, action] of cases) {
          const fetch = push();
          const { description, outcome, row } = yield* apply(
            desired,
            identity,
            fetch,
            revision,
          );
          expect(description.resources).toMatchObject([{ action }]);
          const attributes = yield* outcome;
          expect(attributes).toEqual({
            digest: desired.artifact.digest,
          });
          expect(row).toMatchObject({
            attr: {
              digest: desired.artifact.digest,
              configurationRevision: revision,
            },
          });
          expect(
            Array.map(fetch.mock.calls, ([endpoint]) =>
              globalThis.String(endpoint),
            ),
          ).toEqual(
            action === "noop"
              ? []
              : Array.map(
                  ["start_push", "wait_for_schema", "finish_push"],
                  (operation) =>
                    `${desired.target.url}/api/deploy2/${operation}`,
                ),
          );
        }
        const fetch = push();
        const removed = yield* apply(null, null, fetch);
        expect(removed.description.resources).toMatchObject([
          { action: "delete" },
        ]);
        expect(Exit.isSuccess(removed.outcome)).toBe(true);
        expect(removed.row).toBeUndefined();
        expect(fetch).not.toHaveBeenCalled();
      }),
  );

  it.effect("doesn't claim a failed update and retries on the next apply", () =>
    Effect.gen(function* () {
      const apply = yield* harness;
      const first = { target, artifact: yield* artifact(1) };
      const second = { target, artifact: yield* artifact(2) };
      const created = yield* apply(first, deployment, push());
      expect(Exit.isSuccess(created.outcome)).toBe(true);
      const denied = vi
        .fn<typeof globalThis.fetch>()
        .mockResolvedValue(
          Response.json({ message: "sensitive-response" }, { status: 403 }),
        );
      const failed = yield* apply(second, deployment, denied);
      expect(Exit.isFailure(failed.outcome)).toBe(true);
      expect(failed.row).toMatchObject({
        status: "updating",
        attr: { digest: first.artifact.digest },
      });
      const retried = yield* apply(second, deployment, push());
      expect(retried.row).toMatchObject({
        status: "updated",
        attr: { digest: second.artifact.digest },
      });
    }),
  );

  it.effect("rejects a copied digest before planning a known-target push", () =>
    Effect.gen(function* () {
      const apply = yield* harness;
      const fetch = push();
      const build = yield* artifact(1);
      const other = yield* artifact(2);
      const result = yield* Effect.exit(
        apply(
          { target, artifact: withCopiedDigest(other, build.digest) },
          deployment,
          fetch,
        ),
      );
      expect(Exit.isFailure(result)).toBe(true);
      if (Exit.isFailure(result)) {
        const diagnostic = Cause.pretty(result.cause);
        expectPrivate(diagnostic);
        expect(diagnostic).toContain("Deployment artifact digest mismatch");
      }
      expect(fetch).not.toHaveBeenCalled();
    }),
  );

  it.effect(
    "refuses absent releases, unsafe URLs and endpoint disagreement without uploading",
    () =>
      Effect.gen(function* () {
        const release = { target, artifact: yield* artifact(1) };
        for (const [desired, identity] of [
          [null, deployment],
          [
            release,
            { ...deployment, url: "https://sensitive-user@example.invalid" },
          ],
          [
            release,
            { ...deployment, url: Output.literal("http://127.0.0.1:3211") },
          ],
        ] as const) {
          const apply = yield* harness;
          const fetch = push();
          const failed = yield* apply(desired, identity, fetch);
          expect(Exit.isFailure(failed.outcome)).toBe(true);
          expect(failed.row).toMatchObject({ status: "creating" });
          expect(fetch).not.toHaveBeenCalled();
        }
      }),
  );
});
