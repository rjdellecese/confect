import { Ref } from "@confect/core";
import { rejects } from "node:assert/strict";
import { Assert, Test } from "effect/testing";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import { createRemoteJWKSet, errors, jwtVerify } from "jose";
import refs from "confect-local-backend/refs";
import * as LocalBackend from "confect-local-backend/LocalBackend";

export default Test.root("authentication")(function* () {
  yield* Test.suite({
    label: "deployment JWT signing",
    shared: LocalBackend.layer,
  })(function* () {
    for (const aud of [
      "confect-integration",
      ["confect-integration", "another-service"],
    ]) {
      yield* Test.test(
        `verifies deployment signatures for audience ${Formatter.formatJson(aud)}`,
      )(function* () {
        const { client } = yield* LocalBackend.LocalBackend;
        const token = yield* Ref.runWithCodec(
          refs.public.groups.authentication.sign,
          {
            aud,
            expiresInSeconds: 60,
            extraClaims: {
              sub: "signing-user",
              jti: "caller-token-id",
              permissions: ["read", "write"],
              metadata: { enabled: true, count: 2, optional: null },
            },
          },
          (ref, args) => client.mutation(ref, args),
        );
        const jwks = createRemoteJWKSet(
          new URL("/.well-known/jwks.json", client.url),
        );
        const { payload, protectedHeader } = yield* Effect.promise(() =>
          jwtVerify(token, jwks, {
            issuer: client.url,
            audience: "confect-integration",
            algorithms: ["ES256"],
          }),
        );
        Assert.strictEquals(protectedHeader.alg, "ES256");
        Assert.strictEquals(protectedHeader.typ, "JWT");
        Assert.strictEquals(typeof protectedHeader.kid, "string");
        Assert.equals(payload.aud, aud);
        Assert.strictEquals(payload.sub, "signing-user");
        Assert.strictEquals(payload.jti, "caller-token-id");
        Assert.equals(payload.permissions, ["read", "write"]);
        Assert.equals(payload.metadata, {
          enabled: true,
          count: 2,
          optional: null,
        });
        Assert.isNumber(payload.iat);
        Assert.isNumber(payload.exp);
        Assert.strictEquals(payload.exp - payload.iat, 60);
        const expiredAt = DateTime.makeUnsafe((payload.exp + 1) * 1000).pipe(
          DateTime.toDateUtc,
        );
        yield* Effect.promise(() =>
          rejects(
            jwtVerify(token, jwks, { audience: "wrong-service" }),
            errors.JWTClaimValidationFailed,
          ),
        );
        yield* Effect.promise(() =>
          rejects(
            jwtVerify(token, jwks, {
              audience: "confect-integration",
              currentDate: expiredAt,
            }),
            errors.JWTExpired,
          ),
        );
      });
    }

    yield* Test.test("signs in mutation-only middleware")(function* () {
      const { client } = yield* LocalBackend.LocalBackend;
      const jwks = createRemoteJWKSet(
        new URL("/.well-known/jwks.json", client.url),
      );
      const token = yield* Ref.runWithCodec(
        refs.public.groups.authentication.signInMiddleware,
        {},
        (ref, args) => client.mutation(ref, args),
      );
      const { payload } = yield* Effect.promise(() =>
        jwtVerify(token, jwks, {
          issuer: client.url,
          audience: "confect-integration",
          algorithms: ["ES256"],
        }),
      );
      Assert.strictEquals(payload.source, "middleware");
    });

    for (const expiresInSeconds of [1, 3600.9]) {
      yield* Test.test(
        `accepts lifetime ${expiresInSeconds} and truncates fractional seconds`,
      )(function* () {
        const { client } = yield* LocalBackend.LocalBackend;
        const token = yield* Ref.runWithCodec(
          refs.public.groups.authentication.sign,
          { aud: "confect-integration", expiresInSeconds },
          (ref, args) => client.mutation(ref, args),
        );
        const { payload } = yield* Effect.promise(() =>
          jwtVerify(
            token,
            createRemoteJWKSet(new URL("/.well-known/jwks.json", client.url)),
            { audience: "confect-integration", clockTolerance: 5 },
          ),
        );
        Assert.isNumber(payload.iat);
        Assert.isNumber(payload.exp);
        Assert.strictEquals(
          payload.exp - payload.iat,
          Math.floor(expiresInSeconds),
        );
      });
    }

    for (const claim of [
      "iss",
      "iat",
      "exp",
      "nbf",
      "CvxRole",
      "CoNvEx_role",
    ]) {
      yield* Test.test(`rejects reserved claim ${claim} at the backend`)(
        function* () {
          const { client } = yield* LocalBackend.LocalBackend;
          const result = yield* Effect.exit(
            Ref.runWithCodec(
              refs.public.groups.authentication.sign,
              {
                aud: "confect-integration",
                expiresInSeconds: 60,
                extraClaims: { [claim]: "forbidden" },
              },
              (ref, args) => client.mutation(ref, args),
            ),
          );
          Assert.isExitFailure(result);
          Assert.includes(Cause.pretty(result.cause), `'${claim}'`);
          Assert.includes(Cause.pretty(result.cause), "can't be provided");
        },
      );
    }

    for (const { claim, value } of [
      { claim: "sub", value: "" },
      { claim: "sub", value: 123 },
    ]) {
      yield* Test.test(
        `rejects malformed claims ${Formatter.formatJson({ claim, value })} at the backend`,
      )(function* () {
        const { client } = yield* LocalBackend.LocalBackend;
        const result = yield* Effect.exit(
          Ref.runWithCodec(
            refs.public.groups.authentication.sign,
            {
              aud: "confect-integration",
              expiresInSeconds: 60,
              extraClaims: { [claim]: value },
            },
            (ref, args) => client.mutation(ref, args),
          ),
        );
        Assert.isExitFailure(result);
        Assert.includes(Cause.pretty(result.cause), `'${claim}' claim must be`);
      });
    }

    for (const expiresInSeconds of [-1, 0, 0.5, 3601]) {
      yield* Test.test(`rejects lifetime ${expiresInSeconds} at the backend`)(
        function* () {
          const { client } = yield* LocalBackend.LocalBackend;
          const result = yield* Effect.exit(
            Ref.runWithCodec(
              refs.public.groups.authentication.sign,
              { aud: "confect-integration", expiresInSeconds },
              (ref, args) => client.mutation(ref, args),
            ),
          );
          Assert.isExitFailure(result);
          Assert.includes(Cause.pretty(result.cause), "expiresIn");
        },
      );
    }
  });
});
