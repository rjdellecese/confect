import { Assert, Spy, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import * as Context from "effect/Context";
import { MutationAuth as BarrelMutationAuth } from "@confect/server";
import * as MutationAuth from "@confect/server/MutationAuth";
import type {
  MutationAuth as ConvexMutationAuth,
  SignJwtClaims,
  SignJwtOptions,
} from "convex/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

export default Test.root("MutationAuth")(function* () {
  yield* Test.suite("MutationAuth")(function* () {
    yield* Test.fn("exports the service and retains native claim restrictions")(
      () => {
        Assert.strictEquals(
          BarrelMutationAuth.MutationAuth,
          MutationAuth.MutationAuth,
        );
        expectTypeOf<MutationAuth.SignJwtOptions>().toEqualTypeOf<SignJwtOptions>();
        expectTypeOf<MutationAuth.SignJwtClaims>().toEqualTypeOf<SignJwtClaims>();
        expectTypeOf<{ aud: string; sub: string }>().toExtend<SignJwtClaims>();
        expectTypeOf<{ sub: string }>().not.toExtend<SignJwtClaims>();
        expectTypeOf<{
          expiresInSeconds: number;
        }>().not.toExtend<SignJwtOptions>();
        expectTypeOf<{
          aud: string;
          iss: string;
        }>().not.toExtend<SignJwtClaims>();
        expectTypeOf<{
          aud: string;
          exp: number;
        }>().not.toExtend<SignJwtClaims>();
        expectTypeOf<{
          aud: string;
          iat: number;
        }>().not.toExtend<SignJwtClaims>();
        expectTypeOf<{
          aud: string;
          nbf: number;
        }>().not.toExtend<SignJwtClaims>();
        expectTypeOf<{
          aud: string;
          CvxRole: string;
        }>().not.toExtend<SignJwtClaims>();
        expectTypeOf<{
          aud: string;
          CoNvExRole: string;
        }>().not.toExtend<SignJwtClaims>();
      },
    );

    yield* Test.test(
      "signs lazily on each execution without copying or mutating options",
    )(function* () {
      const tokens = ["first", "second", "third"];
      const signJwt = Spy.make<ConvexMutationAuth["signJwt"]>(function (
        this: unknown,
      ) {
        Assert.strictEquals(this, native);
        return Promise.resolve(Assert.present(tokens.shift()));
      });
      const native = { signJwt };
      const options: SignJwtOptions = {
        claims: {
          aud: ["service-a", "service-b"],
          sub: "user",
          role: "reader",
          jti: "correlation",
        },
        expiresInSeconds: 60,
      };
      const layer = MutationAuth.layer(native);
      Assert.strictEquals(Spy.calls(signJwt).length, 0);

      const services = yield* Layer.build(layer);
      const auth = Context.get(services, MutationAuth.MutationAuth);
      const signed = auth.signJwt(options);
      expectTypeOf(signed).toEqualTypeOf<Effect.Effect<string>>();
      Assert.strictEquals(Spy.calls(signJwt).length, 0);
      const first = yield* signed;
      const second = yield* signed;
      const otherOptions = {
        claims: { aud: "service-c" },
        expiresInSeconds: 1,
      };
      const third = yield* auth.signJwt(otherOptions);
      Assert.strictEquals(first, "first");
      Assert.strictEquals(second, "second");
      Assert.strictEquals(third, "third");
      Assert.equals(Spy.args(signJwt), [[options], [options], [otherOptions]]);
      Assert.strictEquals(Spy.args(signJwt)[0]?.[0], options);
      Assert.strictEquals(Spy.args(signJwt)[1]?.[0].claims, options.claims);
      Assert.strictEquals(Spy.args(signJwt)[2]?.[0], otherOptions);
      Assert.strictEquals(Spy.calls(signJwt).length, 3);
      Assert.equals(options, {
        claims: {
          aud: ["service-a", "service-b"],
          sub: "user",
          role: "reader",
          jti: "correlation",
        },
        expiresInSeconds: 60,
      });
    });

    yield* Test.test(
      "preserves rejected promises and synchronous throws as defects",
    )(function* () {
      const failure = new Error("JWT signing failed");
      let calls = 0;
      const signJwt = () => {
        if (++calls === 1) {
          return Promise.reject(failure);
        }
        throw failure;
      };

      const services = yield* Layer.build(MutationAuth.layer({ signJwt }));
      const auth = Context.get(services, MutationAuth.MutationAuth);
      const signed = auth.signJwt({
        claims: { aud: "service" },
        expiresInSeconds: 60,
      });
      const rejected = yield* signed.pipe(Effect.catchDefect(Effect.succeed));
      const thrown = yield* signed.pipe(Effect.catchDefect(Effect.succeed));
      Assert.strictEquals(rejected, failure);
      Assert.strictEquals(thrown, failure);
    });
  });
});
