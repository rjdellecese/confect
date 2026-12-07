import type { SignJwtOptions } from "convex/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FunctionImpl, GroupImpl, MiddlewareImpl } from "../_generated/server";
import { MutationAuth } from "../_generated/services";
import authenticationSpec, {
  SignedToken,
  SignInMiddleware,
} from "./authentication.spec";

const sign = FunctionImpl.make(
  authenticationSpec,
  "sign",
  ({ aud, expiresInSeconds, extraClaims }) =>
    Effect.gen(function* () {
      const auth = yield* MutationAuth;
      const options: SignJwtOptions = {
        claims: { aud, ...extraClaims },
        expiresInSeconds,
      };
      return yield* auth.signJwt(options);
    }),
);

const signInMiddleware = FunctionImpl.make(
  authenticationSpec,
  "signInMiddleware",
  () => Effect.map(SignedToken, ({ token }) => token),
);

const middleware = MiddlewareImpl.make(SignInMiddleware, (handler) =>
  Effect.gen(function* () {
    const auth = yield* MutationAuth;
    const token = yield* auth.signJwt({
      claims: { aud: "confect-integration", source: "middleware" },
      expiresInSeconds: 60,
    });
    return yield* handler.pipe(Effect.provideService(SignedToken, { token }));
  }),
);

export default GroupImpl.make(authenticationSpec).pipe(
  Layer.provide(sign),
  Layer.provide(signInMiddleware),
  Layer.provide(middleware),
  GroupImpl.finalize,
);
