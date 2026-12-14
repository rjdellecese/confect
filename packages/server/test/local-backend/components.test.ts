import { Ref } from "@confect/core";
import { expect, layer } from "@effect/vitest";
import * as LocalBackend from "confect-local-backend/LocalBackend";
import refs from "confect-local-backend/refs";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Random from "effect/Random";
import * as Schedule from "effect/Schedule";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";

const mounts = refs.public.groups.mounts;
const freshCase = Effect.map(Random.nextInt, (id) => ({
  caseId: `mount-${id}`,
}));

const seed = Effect.fn("components.seed")(function* (args: { caseId: string }) {
  const { client } = yield* LocalBackend.LocalBackend;
  return yield* Ref.runWithCodec(mounts.seed, args, (ref, encoded) =>
    client.mutation(ref, encoded),
  );
});

const snapshot = Effect.fn("components.snapshot")(function* (args: {
  caseId: string;
}) {
  const { client } = yield* LocalBackend.LocalBackend;
  return yield* Ref.runWithCodec(mounts.snapshot, args, (ref, encoded) =>
    client.query(ref, encoded),
  );
});

layer(Layer.merge(LocalBackend.layer, FetchHttpClient.layer), {
  timeout: "120 seconds",
  excludeTestServices: true,
})("installed components", (it) => {
  it.effect(
    "isolates two ledgers and their children, retaining the native wire format and a stored foreign ID",
    () =>
      Effect.gen(function* () {
        const args = yield* freshCase;
        const amount = yield* seed(args);
        expect(amount).toBe(7);
        const state = yield* snapshot(args);
        expect(state).toEqual({
          left: { path: "left", entries: [7, 8], history: [7, 8] },
          right: { path: "right", entries: [19], history: [19] },
          raw: ["7", "8"],
          audit: [33],
        });
      }),
  );

  it.effect(
    "validates untrusted wire IDs against the component's own table",
    () =>
      Effect.gen(function* () {
        const { client } = yield* LocalBackend.LocalBackend;
        yield* Effect.promise(() =>
          expect(
            client.query(Ref.getFunctionReference(mounts.lookup), {
              id: "not-a-document-id",
            }),
          ).rejects.toThrow(/ArgumentValidationError/),
        );
      }),
  );

  it.effect(
    "decodes handler and ordered middleware failures and rolls back only the failed subtree",
    () =>
      Effect.gen(function* () {
        const args = yield* freshCase;
        const { client } = yield* LocalBackend.LocalBackend;
        const attempt = (amount: number) =>
          Effect.promise(() =>
            client.mutation(Ref.getFunctionReference(mounts.attempt), {
              ...args,
              amount,
            }),
          );
        const handler = yield* attempt(-3);
        const outer = yield* attempt(101);
        const inner = yield* attempt(61);
        expect(handler).toEqual({ tag: "RejectedEntry", value: -3 });
        expect(outer).toEqual({ tag: "OverLimit", value: 100 });
        expect(inner).toEqual({ tag: "OverLimit", value: 50 });
        const state = yield* snapshot(args);
        expect(state.left).toEqual({ path: "left", entries: [], history: [] });
        expect(state.audit).toEqual([-3, 101, 61]);
      }),
  );

  it.effect(
    "decodes paginated items and shares Convex's pagination limit across installs",
    () =>
      Effect.gen(function* () {
        const { client } = yield* LocalBackend.LocalBackend;
        const args = yield* freshCase;
        yield* seed(args);
        const page = (cursor: string | null, twice = false) =>
          client.query(Ref.getFunctionReference(mounts.page), {
            ...args,
            twice,
            paginationOpts: { numItems: 1, cursor },
          });
        const first = yield* Effect.promise(() => page(null));
        expect(first.page).toEqual([7]);
        expect(first.isDone).toBe(false);
        const second = yield* Effect.promise(() => page(first.continueCursor));
        expect(second.page).toEqual([8]);
        yield* Effect.promise(() =>
          expect(page(null, true)).rejects.toThrow(
            /multiple paginated queries/i,
          ),
        );
      }),
  );

  it.effect(
    "reads a component mutation's stored blob in its action, using a private query",
    () =>
      Effect.gen(function* () {
        const { client } = yield* LocalBackend.LocalBackend;
        const text = "component-local blob";
        const result = yield* Effect.promise(() =>
          client.action(Ref.getFunctionReference(mounts.blob), { text }),
        );
        expect(result).toEqual({ path: "right", text });
      }),
  );

  it.effect(
    "calls a vanilla action from Node with and without a codec contract",
    () =>
      Effect.gen(function* () {
        const { client } = yield* LocalBackend.LocalBackend;
        const result = yield* Effect.promise(() =>
          client.action(
            Ref.getFunctionReference(refs.public.auditNode.double),
            { input: 21 },
          ),
        );
        expect(result).toEqual({ raw: "42", decoded: 42 });
      }),
  );

  it.effect(
    "runs one job from the app and one from a component against its own child",
    () =>
      Effect.gen(function* () {
        const { client } = yield* LocalBackend.LocalBackend;
        const args = yield* freshCase;
        yield* Effect.promise(() =>
          client.mutation(Ref.getFunctionReference(mounts.schedule), args),
        );
        const state = yield* snapshot(args).pipe(
          Effect.repeat({
            schedule: Schedule.spaced("100 millis").pipe(
              Schedule.upTo({ times: 100 }),
            ),
            until: ({ left, right }) =>
              left.entries.length > 0 && right.history.length > 0,
          }),
        );
        expect(state.left).toEqual({
          path: "left",
          entries: [11],
          history: [11],
        });
        expect(state.right).toEqual({
          path: "right",
          entries: [],
          history: [42],
        });
      }),
  );

  it.effect(
    "routes HTTP relative to each mount and nested prefix with the original query string",
    () =>
      Effect.gen(function* () {
        const { siteUrl } = yield* LocalBackend.LocalBackend;
        const args = yield* freshCase;
        yield* seed(args);
        for (const [prefix, path, entries] of [
          ["first", "left", [7, 8]],
          ["second", "right", [19]],
        ] as const) {
          const parent = yield* HttpClient.get(`${siteUrl}/${prefix}/location`);
          expect(parent.status).toBe(200);
          const location = yield* parent.text;
          expect(location).toBe(path);
          const child = yield* HttpClient.get(
            `${siteUrl}/${prefix}/archive/entries?caseId=${args.caseId}`,
          );
          expect(child.status).toBe(200);
          const history = yield* child.json;
          expect(history).toEqual(entries);
        }
        const missing = yield* HttpClient.get(
          `${siteUrl}/archive/entries?caseId=${args.caseId}`,
        );
        expect(missing.status).toBe(404);
      }),
  );
});
