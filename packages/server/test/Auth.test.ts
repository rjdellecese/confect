import { Assert, Spy, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import { deepStrictEqual } from "node:assert/strict";
import * as Auth from "@confect/server/Auth";
import type { Auth as ConvexAuth, UserIdentity } from "convex/server";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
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

export default Test.root("Auth")(function* () {
  yield* Test.suite("Auth")(function* () {
    yield* Test.test("reads the caller's identity on each execution")(
      Effect.gen(function* () {
        const getUserIdentity = Spy.make<ConvexAuth["getUserIdentity"]>(() =>
          Promise.resolve(identity),
        );
        const auth = yield* service({ getUserIdentity });

        Assert.strictEquals(Spy.calls(getUserIdentity).length, 0);
        const first = yield* auth.userIdentity;
        const second = yield* auth.userIdentity;

        deepStrictEqual(first, identity);
        deepStrictEqual(second, identity);
        Assert.strictEquals(Spy.calls(getUserIdentity).length, 2);
      }).pipe(Effect.scoped),
    );

    yield* Test.test(
      "fails with NoUserIdentityFoundError for an anonymous caller",
    )(
      Effect.gen(function* () {
        const auth = yield* service({
          getUserIdentity: () => Promise.resolve(null),
        });

        const error = yield* Effect.flip(auth.userIdentity);

        Assert.strictEquals(Auth.NoUserIdentityFoundError.is(error), true);
      }).pipe(Effect.scoped),
    );

    yield* Test.test(
      "keeps getUserIdentity as the same Effect as userIdentity",
    )(
      Effect.gen(function* () {
        const auth = yield* service({
          getUserIdentity: () => Promise.resolve(identity),
        });

        Assert.strictEquals(auth.getUserIdentity, auth.userIdentity);
      }).pipe(Effect.scoped),
    );

    yield* Test.suite("of")(function* () {
      yield* Test.fn("derives getUserIdentity from userIdentity")(() => {
        const userIdentity = Effect.succeed(identity);
        const auth = Auth.Auth.of({ userIdentity });

        Assert.strictEquals(auth.userIdentity, userIdentity);
        Assert.strictEquals(auth.getUserIdentity, userIdentity);
      });

      yield* Test.fn("accepts a service that provides only getUserIdentity")(
        () => {
          const userIdentity = Effect.succeed(identity);
          const auth = Auth.Auth.of({ getUserIdentity: userIdentity });

          Assert.strictEquals(auth.userIdentity, userIdentity);
          Assert.strictEquals(auth.getUserIdentity, userIdentity);
        },
      );

      yield* Test.fn("keeps both names when a service provides both")(() => {
        const userIdentity = Effect.succeed(identity);
        const getUserIdentity = Effect.succeed({
          ...identity,
          subject: "other",
        });
        const auth = Auth.Auth.of({ userIdentity, getUserIdentity });

        Assert.strictEquals(auth.userIdentity, userIdentity);
        Assert.strictEquals(auth.getUserIdentity, getUserIdentity);
      });

      yield* Test.fn("ignores a name set to undefined")(() => {
        const userIdentity = Effect.succeed(identity);
        const withoutAlias = Auth.Auth.of({
          userIdentity,
          getUserIdentity: undefined,
        });
        const withoutUserIdentity = Auth.Auth.of({
          userIdentity: undefined,
          getUserIdentity: userIdentity,
        });

        Assert.strictEquals(withoutAlias.getUserIdentity, userIdentity);
        Assert.strictEquals(withoutUserIdentity.userIdentity, userIdentity);
        Assert.strictEquals(withoutUserIdentity.getUserIdentity, userIdentity);
      });

      yield* Test.fn(
        "types the service with both names and requires one of them",
      )(() => {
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

  yield* Test.test(
    "recognizes NoUserIdentityFoundError by its runtime marker across module copies",
  )(function* () {
    const copy = yield* RuntimeMarker.reimport<typeof Auth>("Auth");
    yield* RuntimeMarker.verify({
      original: Auth.NoUserIdentityFoundError,
      copy: copy.NoUserIdentityFoundError,
      typeId: "~@confect/server/Auth/NoUserIdentityFoundError",
      fields: {},
      wire: { _tag: "NoUserIdentityFoundError" },
    });
  });
});
