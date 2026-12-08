import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";
import * as Effect from "effect/Effect";
import * as App from "./App.js";

export { AppFunctions } from "./cloudflare-app/confect/stack.js";

const roundTripReference = makeFunctionReference<
  "action",
  { key: string; value: string },
  string | null
>("cache:roundTrip");

/**
 * Copies the fixture application in `./cloudflare-app`, a Confect project whose
 * Node action writes to and reads from a Cloudflare KV namespace through its
 * `Cache` binding, with {@link App.copyFixtureProject}.
 */
export const makeProject = App.copyFixtureProject("cloudflare-app");

/**
 * Calls the fixture application's Node action on the deployment at `url`, which
 * writes `value` under `key` in the KV namespace and returns what it reads
 * back.
 */
export const roundTrip = (url: string, key: string, value: string) =>
  Effect.suspend(() => {
    const client = new ConvexHttpClient(url);
    return Effect.promise(() =>
      client.action(roundTripReference, { key, value }),
    );
  });
