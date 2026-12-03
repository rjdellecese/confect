import * as Borrowed from "../src/BorrowedEnvironmentVariables";
import { ConvexClient } from "../src/ConvexClient";
import { Providers } from "../src/Providers";
import * as ConvexFake from "./fixtures/ConvexFake";
import * as RuntimeMarker from "./RuntimeMarker";
import { expect, it } from "@effect/vitest";
import * as Output from "alchemy/Output";
import { noopSession } from "alchemy/Report";
import { Stack } from "alchemy/Stack";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";

it.effect(
  "recognizes its errors by their runtime markers across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("../src/BorrowedEnvironmentVariables"),
      );
      yield* RuntimeMarker.verify({
        original: Borrowed.ConflictingEnvironmentNames,
        copy: copy.ConflictingEnvironmentNames,
        typeId:
          "~@confect/alchemy/BorrowedEnvironmentVariables/ConflictingEnvironmentNames",
        fields: { names: ["Type", "FQN"] },
        wire: {
          _tag: "ConflictingEnvironmentNames",
          names: ["Type", "FQN"],
        },
      });
      yield* RuntimeMarker.verify({
        original: Borrowed.ReservedEnvironmentVariableName,
        copy: copy.ReservedEnvironmentVariableName,
        typeId:
          "~@confect/alchemy/BorrowedEnvironmentVariables/ReservedEnvironmentVariableName",
        fields: { variableName: "__proto__" },
        wire: {
          _tag: "ReservedEnvironmentVariableName",
          variableName: "__proto__",
        },
      });
      yield* RuntimeMarker.verify({
        original: Borrowed.UnresolvedEnvironmentVariableNames,
        copy: copy.UnresolvedEnvironmentVariableNames,
        typeId:
          "~@confect/alchemy/BorrowedEnvironmentVariables/UnresolvedEnvironmentVariableNames",
        fields: {},
        wire: { _tag: "UnresolvedEnvironmentVariableNames" },
      });
      yield* RuntimeMarker.verify({
        original: Borrowed.UnreadableEnvironmentVariable,
        copy: copy.UnreadableEnvironmentVariable,
        typeId:
          "~@confect/alchemy/BorrowedEnvironmentVariables/UnreadableEnvironmentVariable",
        fields: { variableName: "SECRET" },
        wire: {
          _tag: "UnreadableEnvironmentVariable",
          variableName: "SECRET",
        },
      });
      yield* RuntimeMarker.verify({
        original: Borrowed.BorrowedNameAdded,
        copy: copy.BorrowedNameAdded,
        typeId:
          "~@confect/alchemy/BorrowedEnvironmentVariables/BorrowedNameAdded",
        fields: { variableName: "B" },
        wire: {
          _tag: "BorrowedNameAdded",
          variableName: "B",
        },
      });
      yield* RuntimeMarker.verify({
        original: Borrowed.MissingOriginalValue,
        copy: copy.MissingOriginalValue,
        typeId:
          "~@confect/alchemy/BorrowedEnvironmentVariables/MissingOriginalValue",
        fields: { variableName: "A" },
        wire: {
          _tag: "MissingOriginalValue",
          variableName: "A",
        },
      });
      yield* RuntimeMarker.verify({
        original: Borrowed.UnavailableValue,
        copy: copy.UnavailableValue,
        typeId:
          "~@confect/alchemy/BorrowedEnvironmentVariables/UnavailableValue",
        fields: { variableName: "A" },
        wire: {
          _tag: "UnavailableValue",
          variableName: "A",
        },
      });
      yield* RuntimeMarker.verify({
        original: Borrowed.EnvironmentTargetChange,
        copy: copy.EnvironmentTargetChange,
        typeId:
          "~@confect/alchemy/BorrowedEnvironmentVariables/EnvironmentTargetChange",
        fields: { url: "https://happy-otter-123.convex.cloud" },
        wire: {
          _tag: "EnvironmentTargetChange",
          url: "https://happy-otter-123.convex.cloud",
        },
      });
    }),
);

const url = "https://happy-otter-123.convex.cloud";
const key = Redacted.make("prod:happy-otter-123|current");
const previousKey = Redacted.make("prod:happy-otter-123|previous");
const values = (plain: Readonly<Record<string, string>>) =>
  Record.map(plain, (value) => Redacted.make(value));
const plain = (secrets: Readonly<Record<string, Redacted.Redacted<string>>>) =>
  Record.map(secrets, Redacted.value);
const desired = (variables: Readonly<Record<string, string>>) => ({
  url,
  deployKey: key,
  variables: values(variables),
});
const edit = (
  variables: Readonly<Record<string, string>>,
  live: Readonly<Record<string, string>>,
  saved: Borrowed.Borrow | undefined,
) => {
  const result = Borrowed.decide(desired(variables), values(live), saved);
  if (Result.isFailure(result)) {
    return result.failure;
  }
  const { claiming, changes, attributes, during } = result.success;
  return {
    claiming,
    changes: plain(changes),
    names: attributes.names,
    after: attributes.borrow,
    during: during.borrow,
  };
};

it("borrows readable names, restores released ones, and refuses names it never borrowed", () => {
  const managing = Borrowed.Borrow.Managing({
    originals: values({ A: "original" }),
    applied: values({ A: "applied" }),
    deployKey: previousKey,
  });
  const claim = edit({ A: "new" }, { A: "original" }, undefined);
  expect(claim).toMatchObject({
    claiming: true,
    changes: { A: "new" },
    names: ["A"],
    after: { _tag: "Managing" },
  });
  expect(
    "after" in claim && claim.after._tag === "Managing"
      ? [plain(claim.after.originals), Redacted.value(claim.after.deployKey)]
      : undefined,
  ).toEqual([{ A: "original" }, "prod:happy-otter-123|current"]);
  expect(edit({ A: "new" }, {}, undefined)).toMatchObject({
    _tag: "UnreadableEnvironmentVariable",
    variableName: "A",
  });
  expect(edit({ A: "applied" }, { A: "applied" }, managing)).toMatchObject({
    claiming: false,
    changes: {},
  });
  const release = edit({}, { A: "applied" }, managing);
  expect(release).toMatchObject({
    changes: { A: "original" },
    names: [],
    after: { _tag: "Released" },
  });
  expect(
    "during" in release && release.during._tag === "Managing"
      ? Redacted.value(release.during.deployKey)
      : undefined,
  ).toBe("prod:happy-otter-123|previous");
  expect(
    edit({ A: "x", B: "y" }, { A: "applied", B: "b" }, managing),
  ).toMatchObject({ _tag: "BorrowedNameAdded", variableName: "B" });
  expect(
    edit(
      { B: "y" },
      { B: "b" },
      Borrowed.Borrow.Adopting({ originals: values({ A: "a" }) }),
    ),
  ).toMatchObject({ _tag: "BorrowedNameAdded", variableName: "B" });
  expect(
    edit({ A: "x" }, { A: "a" }, Borrowed.Borrow.Released()),
  ).toMatchObject({
    _tag: "BorrowedNameAdded",
    variableName: "A",
  });
  expect(
    edit(
      {},
      { A: "a" },
      Borrowed.Borrow.Managing({
        originals: {},
        applied: values({ A: "a" }),
        deployKey: key,
      }),
    ),
  ).toMatchObject({ changes: {}, after: { _tag: "Released" } });
});

it("releases an adoption that never wrote without restoring its stale originals", () => {
  const released = edit(
    {},
    { A: "external" },
    Borrowed.Borrow.Adopting({ originals: values({ A: "a0" }) }),
  );
  expect(released).toMatchObject({
    claiming: false,
    names: [],
    after: { _tag: "Released" },
  });
  expect("changes" in released ? released.changes : undefined).toEqual({});
});

const lifecycle = { id: "Map", fqn: "Map", instanceId: "01" };
const target = { name: "happy-otter-123", url };

it.effect(
  "refuses a mismatched target, a URL with credentials, or a reserved name before calling Convex",
  () =>
    Effect.gen(function* () {
      const fake = ConvexFake.make();
      const provider = yield* Borrowed.provider.pipe(
        Effect.provideService(ConvexClient, fake.client),
      );
      const olds = {
        deployment: target,
        deployKey: key,
        variables: { A: "a" },
      };
      const output = {
        url,
        names: ["A"],
        borrow: Borrowed.Borrow.Managing({
          originals: values({ A: "original" }),
          applied: values({ A: "a" }),
          deployKey: key,
        }),
      };
      const cases = [
        {
          news: {
            ...olds,
            deployment: { name: "other-deployment", url },
          },
          expected: { _tag: "InvalidTarget", field: "deploymentName" },
        },
        {
          news: {
            ...olds,
            deployment: {
              name: "other",
              url: "https://token-in-url@other.convex.cloud/?key=secret-query",
            },
          },
          expected: { _tag: "InvalidTarget", field: "url" },
        },
        ...Array.map(
          ["__proto__", "__redacted__", "__date__", "__bytes__"],
          (variableName) => ({
            news: { ...olds, variables: { A: "a", [variableName]: "value" } },
            expected: {
              _tag: "ReservedEnvironmentVariableName",
              variableName,
            },
          }),
        ),
      ];
      for (const { news, expected } of cases) {
        const failures = [
          yield* Effect.flip(
            provider.read({ ...lifecycle, olds: news, output: undefined }),
          ),
          yield* Effect.flip(
            provider.diff({
              ...lifecycle,
              olds,
              news,
              output,
              oldBindings: [],
              newBindings: [],
            }),
          ),
          yield* Effect.flip(
            provider.reconcile({
              ...lifecycle,
              olds,
              news,
              output,
              session: noopSession,
              bindings: [],
            }),
          ),
        ];
        for (const failure of failures) {
          expect(failure).toMatchObject(expected);
          const diagnostic = Cause.fail(failure).pipe(Cause.pretty);
          expect(diagnostic).not.toContain("token-in-url");
          expect(diagnostic).not.toContain("secret-query");
        }
      }
      expect(fake.calls).toEqual([]);
    }),
);

const declaring = <A, E>(declaration: Effect.Effect<A, E, Providers>) =>
  declaration.pipe(
    Effect.catchDefect(Effect.succeed),
    Effect.provideService(Stack, {
      name: "test",
      stage: "test",
      resources: {},
      bindings: {},
      actions: {},
    }),
    Effect.provideService(Providers, {
      kind: "ProviderCollection",
      providers: {},
      get: () => undefined,
    }),
  );

it.effect(
  "checks the names of a map declared through an Effect and refuses a map that Alchemy would resolve later",
  () =>
    Effect.gen(function* () {
      const declare = yield* Borrowed.BorrowedEnvironmentVariables;
      const props = { deployment: target, deployKey: key };
      for (const variableName of [
        "__proto__",
        "__redacted__",
        "__date__",
        "__bytes__",
      ]) {
        const variables = { READABLE: "next", [variableName]: "value" };
        for (const declared of [
          declare("Direct", { ...props, variables }),
          declare("ViaEffect", Effect.succeed({ ...props, variables })),
        ]) {
          const refused = yield* declaring(declared);
          expect(refused).toMatchObject({
            _tag: "ReservedEnvironmentVariableName",
            variableName,
          });
        }
      }
      const config = yield* declaring(
        declare("Config", {
          ...props,
          variables: Config.succeed({ __bytes__: "value" }),
        }),
      );
      expect(Borrowed.UnresolvedEnvironmentVariableNames.is(config)).toBe(true);
      const ref = yield* Borrowed.BorrowedEnvironmentVariables.ref("External", {
        stage: "other",
      });
      expect(Output.isRefExpr(ref)).toBe(true);
    }),
);
