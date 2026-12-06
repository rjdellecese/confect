import { Random } from "alchemy/Random";
import type { Stage } from "alchemy/Stage";
import * as Config from "effect/Config";
import type { ConfigError } from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

export const Token = Random("Token");

export class Greeter extends Context.Service<
  Greeter,
  { readonly greet: (name: string) => Effect.Effect<string> }
>()("confect-alchemy-bindings-prototype/Greeter") {}

let constructions = 0;

// `Random` is a core resource whose provider is not a provider collection, so
// its requirement is erased here. A real cloud binding needs no cast.
export const GreeterLive = Layer.effect(
  Greeter,
  Effect.gen(function* () {
    constructions += 1;
    const built = constructions;
    const random = yield* Token;
    const token = yield* random.text;
    const greeting = yield* Config.String("GREETING");
    return {
      greet: (name: string) =>
        Effect.map(
          token,
          (text) =>
            `${greeting}, ${name} [token ${Redacted.value(text).slice(0, 8)}, construction ${built}]`,
        ),
    };
  }),
) as unknown as Layer.Layer<Greeter, ConfigError, Stage>;
