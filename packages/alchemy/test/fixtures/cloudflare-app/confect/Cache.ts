import { Namespace } from "@alchemy.run/cloudflare/KV/Namespace";
import { ReadWriteNamespace } from "@alchemy.run/cloudflare/KV/ReadWriteNamespace";
import { ReadWriteNamespaceHttp } from "@alchemy.run/cloudflare/KV/ReadWriteNamespaceHttp";
import { Bindings } from "@confect/alchemy";
import type { RuntimeContext } from "alchemy/RuntimeContext";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

const Namespace_ = Namespace("Cache");

/**
 * A Cloudflare KV namespace that deployed functions reach over HTTP.
 */
export class Cache extends Context.Service<
  Cache,
  {
    /**
     * Writes `value` under `key`, then reads `key` back.
     */
    readonly roundTrip: (
      key: string,
      value: string,
    ) => Effect.Effect<string | null, never, RuntimeContext>;
  }
>()("confect-alchemy-cloudflare-fixtures/confect/Cache") {}

const CacheLive = Layer.effect(
  Cache,
  Effect.gen(function* () {
    const namespace = yield* ReadWriteNamespace(Namespace_);
    return {
      roundTrip: (key, value) =>
        namespace
          .put(key, value)
          .pipe(Effect.andThen(namespace.get(key)), Effect.orDie),
    };
  }),
).pipe(Layer.provide(ReadWriteNamespaceHttp));

export const cache = Bindings.make("Cache", CacheLive);
