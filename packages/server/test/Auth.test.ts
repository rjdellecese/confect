import * as Auth from "@confect/server/Auth";
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import type { Auth as ConvexAuth, UserIdentity } from "convex/server";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { vi } from "vitest";
import * as RuntimeMarker from "./RuntimeMarker";

const identity: UserIdentity = {
  subject: "user-1",
  issuer: "https://auth.example.com",
  tokenIdentifier: "https://auth.example.com|user-1",
};

const service = Effect.fnUntraced(function* (native: ConvexAuth) {
  const services = yield* Layer.build(Auth.layer(native));
  return Context.get(services, Auth.Auth);
});

describe("Auth", () => {
  it.effect("reads the caller's identity on each execution", () =>
    Effect.gen(function* () {
      const getUserIdentity = vi
        .fn<ConvexAuth["getUserIdentity"]>()
        .mockResolvedValue(identity);
      const auth = yield* service({ getUserIdentity });

      expect(getUserIdentity).not.toHaveBeenCalled();
      const first = yield* auth.userIdentity;
      const second = yield* auth.userIdentity;

      expect(first).toStrictEqual(identity);
      expect(second).toStrictEqual(identity);
      expect(getUserIdentity).toHaveBeenCalledTimes(2);
    }).pipe(Effect.scoped),
  );

  it.effect("fails with NoUserIdentityFoundError for an anonymous caller", () =>
    Effect.gen(function* () {
      const auth = yield* service({
        getUserIdentity: () => Promise.resolve(null),
      });

      const error = yield* Effect.flip(auth.userIdentity);

      expect(Auth.NoUserIdentityFoundError.is(error)).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps getUserIdentity as the same Effect as userIdentity", () =>
    Effect.gen(function* () {
      const auth = yield* service({
        getUserIdentity: () => Promise.resolve(identity),
      });

      expect(auth.getUserIdentity).toBe(auth.userIdentity);
    }).pipe(Effect.scoped),
  );

  describe("of", () => {
    it("derives getUserIdentity from userIdentity", () => {
      const userIdentity = Effect.succeed(identity);
      const auth = Auth.Auth.of({ userIdentity });

      expect(auth.userIdentity).toBe(userIdentity);
      expect(auth.getUserIdentity).toBe(userIdentity);
    });

    it("accepts a service that provides only getUserIdentity", () => {
      const userIdentity = Effect.succeed(identity);
      const auth = Auth.Auth.of({ getUserIdentity: userIdentity });

      expect(auth.userIdentity).toBe(userIdentity);
      expect(auth.getUserIdentity).toBe(userIdentity);
    });

    it("keeps both names when a service provides both", () => {
      const userIdentity = Effect.succeed(identity);
      const getUserIdentity = Effect.succeed({ ...identity, subject: "other" });
      const auth = Auth.Auth.of({ userIdentity, getUserIdentity });

      expect(auth.userIdentity).toBe(userIdentity);
      expect(auth.getUserIdentity).toBe(getUserIdentity);
    });

    it("ignores a name set to undefined", () => {
      const userIdentity = Effect.succeed(identity);
      const withoutAlias = Auth.Auth.of({
        userIdentity,
        getUserIdentity: undefined,
      });
      const withoutUserIdentity = Auth.Auth.of({
        userIdentity: undefined,
        getUserIdentity: userIdentity,
      });

      expect(withoutAlias.getUserIdentity).toBe(userIdentity);
      expect(withoutUserIdentity.userIdentity).toBe(userIdentity);
      expect(withoutUserIdentity.getUserIdentity).toBe(userIdentity);
    });

    it("types the service with both names and requires one of them", () => {
      expectTypeOf<Auth.Auth["Service"]["userIdentity"]>().toEqualTypeOf<
        Effect.Effect<UserIdentity, Auth.NoUserIdentityFoundError>
      >();
      expectTypeOf<Auth.Auth["Service"]["getUserIdentity"]>().toEqualTypeOf<
        Auth.Auth["Service"]["userIdentity"]
      >();
      // @ts-expect-error `Auth.of` needs `userIdentity`.
      Auth.Auth.of({});
      // @ts-expect-error `Auth.of` needs one name set to an Effect.
      Auth.Auth.of({ userIdentity: undefined, getUserIdentity: undefined });
      const partial: Partial<Auth.Auth["Service"]> = {};
      // @ts-expect-error A partial service may lack both names.
      Auth.Auth.of(partial);
    });
  });
});

it.effect(
  "recognizes NoUserIdentityFoundError by its runtime marker across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("@confect/server/Auth"),
      );
      yield* RuntimeMarker.verify({
        original: Auth.NoUserIdentityFoundError,
        copy: copy.NoUserIdentityFoundError,
        typeId: "~@confect/server/Auth/NoUserIdentityFoundError",
        fields: {},
        wire: { _tag: "NoUserIdentityFoundError" },
      });
    }),
);
