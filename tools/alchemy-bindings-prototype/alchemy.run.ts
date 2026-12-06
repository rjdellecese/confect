import * as Convex from "@alchemy.run/convex";
import * as Alchemy from "alchemy";
import { RandomProvider } from "alchemy/Random";
import * as Layer from "effect/Layer";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { GreeterLive } from "./confect/greeter.ts";

export default Alchemy.Stack(
  "ConfectBindingsPrototype",
  {
    providers: Layer.mergeAll(Convex.providers(), RandomProvider()),
    state: Alchemy.localState(),
  },
  Effect.gen(function* () {
    const functions = yield* Convex.Functions("Functions", {
      backend: {
        url: process.env.BACKEND_URL!,
        adminKey: Redacted.make(process.env.BACKEND_ADMIN_KEY!),
      },
      rootDir: ".",
      functions: GreeterLive,
    });
    return { url: functions.url };
  }),
);
