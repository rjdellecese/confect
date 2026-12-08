import { Bindings } from "@confect/alchemy";
import * as Output from "alchemy/Output";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

declare global {
  var __ALCHEMY_RUNTIME__: boolean | undefined;
}

/**
 * What the fixture's functions read from the stack that deployed them.
 */
export class Settings extends Context.Service<
  Settings,
  {
    /**
     * A value the binding recorded at deploy.
     */
    readonly greeting: string;
    /**
     * A secret the binding recorded at deploy.
     */
    readonly token: string;
    /**
     * A value the constructor read from `Config` on the deploying machine.
     */
    readonly region: string;
  }
>()("confect-alchemy-fixtures/confect/Settings") {}

/**
 * A binding in the shape of Alchemy's own: at deploy it records values on the
 * deployment, and wherever it is constructed it reads them back.
 */
export const SettingsLive = Layer.effect(
  Settings,
  Effect.gen(function* () {
    const runtimeContext = yield* RuntimeContext;
    if (globalThis.__ALCHEMY_RUNTIME__ !== true) {
      yield* runtimeContext.set(
        "SETTINGS_GREETING",
        Output.literal("Howdy from the stack"),
      );
      yield* runtimeContext.set(
        "SETTINGS_TOKEN",
        Output.literal(Redacted.make("bound-token")),
      );
    }
    const greeting = yield* runtimeContext.get<string>("SETTINGS_GREETING");
    const token =
      yield* runtimeContext.get<Redacted.Redacted<string>>("SETTINGS_TOKEN");
    const region = yield* Config.String("SETTINGS_REGION");
    return {
      greeting: greeting ?? "",
      token: token === undefined ? "" : Redacted.value(token),
      region,
    };
  }),
);

export const settings = Bindings.make("Settings", SettingsLive);
