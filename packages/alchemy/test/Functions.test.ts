import * as Confect from "@confect/alchemy";
import { Artifact } from "@confect/bundle";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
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
import * as Option from "effect/Option";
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
              deploymentId: identity.deploymentId,
              origin: identity.url,
              configurationRevision,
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
    return { ...result, stack, dotAlchemy };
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

const previewHarness = Effect.gen(function* () {
  const state = Alchemy.inMemoryState();
  const previous = yield* artifact(1);
  const candidate = yield* artifact(2);
  const compile = (
    build: Artifact.Artifact | null,
    identity = deployment,
    revision = "",
  ) =>
    Alchemy.Stack(
      "Notes",
      { providers: Confect.providers(), state },
      Effect.gen(function* () {
        if (build === null) {
          return {};
        }
        const code = yield* Confect.Functions("Code", {
          deployment: identity,
          release: {
            artifact: build,
            target: { ...target, url: identity.url.value },
          },
          configurationRevision: Output.literal(revision),
        }).pipe(Namespace.push("Notes"));
        return { digest: code.digest };
      }),
    ).pipe(Effect.provideService(Alchemy.Stage, "test"));
  const fqn = "Notes/Code";
  const first = yield* compile(previous);
  const create = yield* Alchemy.Plan.make(first).pipe(
    Effect.provide(first.services),
  );
  const initial = yield* Confect.preview(create, fqn, previous).pipe(
    Effect.provide(first.services),
  );
  const fetch = push();
  yield* Alchemy.apply(create).pipe(
    Effect.provide(first.services),
    Effect.provideService(FetchHttpClient.Fetch, fetch),
  );
  const next = yield* compile(candidate);
  const plan = yield* Alchemy.Plan.make(next).pipe(
    Effect.provide(next.services),
  );
  const store = yield* Effect.flatten(State.State).pipe(
    Effect.provide(next.services),
  );
  const key = { stack: next.name, stage: next.stage, fqn };
  const inspect = (stack: typeof next, retained = previous) =>
    Alchemy.Plan.make(stack).pipe(
      Effect.flatMap((planned) => Confect.preview(planned, fqn, retained)),
      Effect.provide(stack.services),
    );
  return {
    previous,
    candidate,
    compile,
    fqn,
    first,
    initial,
    fetch,
    next,
    plan,
    store,
    key,
    inspect,
  };
});

layer(NodeServices.layer)("Alchemy lifecycle", (it) => {
  it.effect(
    "compares the plan's candidate only to its own acknowledged build",
    () =>
      Effect.gen(function* () {
        const {
          previous,
          candidate,
          fqn,
          first,
          initial,
          fetch,
          next,
          plan,
          store,
          key,
          inspect,
        } = yield* previewHarness;
        expect(initial).toMatchObject({
          action: "create",
          baseline: { _tag: "NoReceipt" },
          digestChange: "Unknown",
          deploymentIdChange: "Unknown",
          originChange: "Unknown",
          configurationRevisionChange: "Unknown",
          liveCode: "Unknown",
        });
        const preview = (retained?: Artifact.Artifact) =>
          Confect.preview(plan, fqn, retained).pipe(
            Effect.provide(next.services),
          );
        const changes = yield* preview(previous);
        expect(changes).toEqual({
          action: "update",
          candidateDigest: candidate.digest,
          digestChange: "Changed",
          deploymentIdChange: "Unchanged",
          originChange: "Unchanged",
          configurationRevisionChange: "Unchanged",
          baseline: {
            _tag: "Compared",
            diff: Artifact.diff(previous, candidate),
          },
          liveCode: "Unknown",
        });
        const previewText = yield* Schema.encodeEffect(Json)(changes);
        expectPrivate(previewText);
        expect((yield* preview()).baseline).toEqual({
          _tag: "MissingArtifact",
          receiptDigest: previous.digest,
        });
        expect((yield* preview(candidate)).baseline).toEqual({
          _tag: "DigestMismatch",
          receiptDigest: previous.digest,
          retainedDigest: candidate.digest,
        });
        const forged = yield* preview(
          withCopiedDigest(candidate, previous.digest),
        ).pipe(Effect.flip);
        expect(forged._tag).toBe("DigestMismatchError");
        for (const mismatch of [
          Confect.preview(plan, fqn, previous).pipe(
            Effect.provide(first.services),
          ),
          Confect.preview(plan, "Code", previous).pipe(
            Effect.provide(next.services),
          ),
        ]) {
          const error = yield* Effect.flip(mismatch);
          expect(Confect.MissingReleaseError.is(error)).toBe(true);
        }
        expect(fetch).toHaveBeenCalledTimes(3);
        const saved = plan.resources[fqn].state;
        if (saved?.status !== "created") {
          return expect.fail("Expected a committed Functions receipt");
        }
        yield* store.set({
          ...key,
          value: { ...saved, attr: { ...saved.attr, deploymentId: 43 } },
        });
        const inconsistent = yield* inspect(next);
        expect(inconsistent).toMatchObject({
          baseline: { _tag: "InvalidReceipt" },
          digestChange: "Unknown",
          deploymentIdChange: "Unknown",
        });
        expect((yield* preview(previous)).baseline._tag).toBe("Compared");
      }),
  );

  it.effect(
    "compares target and revision changes separately from the build",
    () =>
      Effect.gen(function* () {
        const { compile, previous, inspect } = yield* previewHarness;
        const revised = yield* compile(previous, deployment, "b");
        const configurationOnly = yield* inspect(revised);
        expect(configurationOnly).toMatchObject({
          action: "update",
          deploymentIdChange: "Unchanged",
          originChange: "Unchanged",
          configurationRevisionChange: "Changed",
          digestChange: "Unchanged",
        });
        const replacement = yield* compile(
          previous,
          {
            deploymentId: Output.literal(43),
            url: Output.literal("http://127.0.0.1:3220/"),
          },
          "b",
        );
        const replaced = yield* inspect(replacement);
        expect(replaced).toMatchObject({
          action: "update",
          deploymentIdChange: "Changed",
          originChange: "Changed",
          configurationRevisionChange: "Changed",
          digestChange: "Unchanged",
          baseline: {
            _tag: "Compared",
            diff: { definitions: [], modules: [] },
          },
        });
      }),
  );

  it.effect("rejects an interrupted update whose two receipts disagree", () =>
    Effect.gen(function* () {
      const { compile, candidate, store, key, inspect } = yield* previewHarness;
      const revised = yield* compile(candidate, deployment, "attempted");
      const failed = yield* Alchemy.Plan.make(revised).pipe(
        Effect.flatMap(Alchemy.apply),
        Effect.provide(revised.services),
        Effect.provideService(FetchHttpClient.Fetch, push(Response.json({}))),
        Effect.exit,
      );
      expect(Exit.isFailure(failed)).toBe(true);
      const saved = yield* store.get(key);
      if (saved?.kind === "action" || saved?.status !== "updating") {
        return expect.fail("Expected an interrupted Functions update");
      }
      const valid = yield* inspect(revised);
      expect(valid.configurationRevisionChange).toBe("Changed");
      expect(valid.baseline._tag).toBe("Compared");
      yield* store.set({
        ...key,
        value: {
          ...saved,
          old: {
            ...saved.old,
            attr: { ...saved.old.attr, digest: candidate.digest },
          },
        },
      });
      const conflicting = yield* inspect(revised, candidate);
      expect(conflicting.baseline._tag).toBe("InvalidReceipt");
      expect(conflicting.digestChange).toBe("Unknown");
      const otherInstance = { ...saved.old, instanceId: "another-resource" };
      yield* store.set({ ...key, value: { ...saved, old: otherInstance } });
      const wrongInstance = yield* inspect(revised);
      expect(wrongInstance.baseline._tag).toBe("InvalidReceipt");
    }),
  );

  it.effect(
    "rejects a prohibited HTTP origin in both desired and saved identities",
    () =>
      Effect.gen(function* () {
        const { compile, candidate, store, key, inspect, plan, next, fqn } =
          yield* previewHarness;
        const origin = "http://example.com";
        const prohibited = yield* compile(candidate, {
          ...deployment,
          url: Output.literal(origin),
        });
        const update = yield* inspect(prohibited);
        expect(update.originChange).toBe("Invalid");
        const saved = plan.resources[fqn].state;
        if (saved?.status !== "created") {
          return expect.fail("Expected a committed Functions receipt");
        }
        yield* store.set({
          ...key,
          value: {
            ...saved,
            attr: { ...saved.attr, origin },
            props: { ...saved.props, origin },
          },
        });
        const inconsistent = yield* inspect(next);
        expect(inconsistent.baseline._tag).toBe("InvalidReceipt");
        yield* store.delete(key);
        const create = yield* inspect(prohibited);
        expect(create.originChange).toBe("Invalid");
        const fetch = push();
        const rejected = yield* Alchemy.Plan.make(prohibited).pipe(
          Effect.flatMap(Alchemy.apply),
          Effect.provide(prohibited.services),
          Effect.provideService(FetchHttpClient.Fetch, fetch),
          Effect.exit,
        );
        expect(Exit.isFailure(rejected)).toBe(true);
        expect(fetch).not.toHaveBeenCalled();
        const retry = yield* inspect(next);
        expect(retry.baseline._tag).toBe("NoReceipt");
      }),
  );

  it.effect(
    "checks a fixed target even when the deployment URL is deferred",
    () =>
      Effect.gen(function* () {
        const build = yield* artifact(1);
        const stack = yield* Alchemy.Stack(
          "Deferred",
          { providers: Confect.providers(), state: Alchemy.inMemoryState() },
          Effect.gen(function* () {
            const upstream = yield* Confect.Functions("Upstream", {
              deployment,
              release: { artifact: build, target },
            });
            const identity = {
              deploymentId: upstream.deploymentId,
              url: upstream.origin,
            };
            yield* Confect.Functions("Valid", {
              deployment: identity,
              release: { artifact: build, target },
            });
            yield* Confect.Functions("Invalid", {
              deployment: identity,
              release: {
                artifact: build,
                target: { ...target, url: "http://example.com" },
              },
            });
          }),
        ).pipe(Effect.provideService(Alchemy.Stage, "test"));
        yield* Effect.gen(function* () {
          const plan = yield* Alchemy.Plan.make(stack);
          const valid = yield* Confect.preview(plan, "Valid");
          const invalid = yield* Confect.preview(plan, "Invalid");
          expect(valid.originChange).toBe("Deferred");
          expect(invalid.originChange).toBe("Invalid");
        }).pipe(Effect.provide(stack.services));
      }),
  );

  it.effect(
    "does not use stale saved props as the desired origin on noop",
    () =>
      Effect.gen(function* () {
        const { store, key, inspect, plan, first, fqn } = yield* previewHarness;
        const saved = plan.resources[fqn].state;
        if (saved?.status !== "created") {
          return expect.fail("Expected a committed Functions receipt");
        }
        yield* store.set({
          ...key,
          value: { ...saved, props: { ...saved.props, origin: null } },
        });
        const preview = yield* inspect(first);
        expect(preview).toMatchObject({
          action: "noop",
          baseline: { _tag: "InvalidReceipt" },
          originChange: "Unknown",
        });
      }),
  );

  it.effect.each([undefined, "failed"])(
    "rejects saved status %s as evidence of a push",
    (status) =>
      Effect.gen(function* () {
        const apply = yield* harness;
        const previous = yield* artifact(1);
        const { stack, row, dotAlchemy, outcome } = yield* apply(
          { artifact: previous, target },
          deployment,
          push(),
        );
        yield* outcome;
        const fs = yield* FileSystem.FileSystem;
        const files = yield* fs.readDirectory(dotAlchemy, { recursive: true });
        const file = Array.findFirst(files, String.endsWith("Code.json"));
        if (Option.isNone(file)) {
          return expect.fail("Expected a saved Functions row");
        }
        const corrupted = yield* Schema.encodeEffect(Json)({ ...row, status });
        yield* fs.writeFileString(`${dotAlchemy}/${file.value}`, corrupted);
        const preview = yield* Alchemy.Plan.make(stack).pipe(
          Effect.flatMap((plan) => Confect.preview(plan, "Code", previous)),
          Effect.provide(stack.services),
        );
        expect(preview).toMatchObject({
          action: "noop",
          baseline: { _tag: "InvalidReceipt" },
          digestChange: "Unknown",
        });
      }),
  );

  it.effect("keeps the last receipt when removing its state row fails", () =>
    Effect.gen(function* () {
      const { compile, candidate, store, key, inspect, next } =
        yield* previewHarness;
      const removed = yield* compile(null);
      const failure = yield* Alchemy.Plan.make(removed).pipe(
        Effect.flatMap(Alchemy.apply),
        Effect.provideService(
          State.State,
          Effect.succeed({
            ...store,
            delete: () =>
              Effect.fail(
                new State.StateStoreError({ message: "Interrupted removal" }),
              ),
          }),
        ),
        Effect.provide(removed.services),
        Effect.exit,
      );
      expect(Exit.isFailure(failure)).toBe(true);
      const saved = yield* store.get(key);
      expect(saved?.status).toBe("deleting");
      const restored = yield* inspect(next);
      expect(restored).toMatchObject({
        action: "create",
        digestChange: "Changed",
        originChange: "Unchanged",
        baseline: { _tag: "Compared" },
      });
      const moved = yield* compile(
        candidate,
        { ...deployment, deploymentId: Output.literal(43) },
        "b",
      );
      const changed = yield* inspect(moved);
      expect(changed).toMatchObject({
        action: "create",
        deploymentIdChange: "Changed",
        configurationRevisionChange: "Changed",
        baseline: { _tag: "Compared" },
      });
    }),
  );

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
