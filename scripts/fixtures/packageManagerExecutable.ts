import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as BunServices from "@effect/platform-bun/BunServices";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import { packageManagerExecutable } from "../checkConsumers";

packageManagerExecutable("pnpm", Bun.argv[2]!, Bun.argv[3]!).pipe(
  Effect.catchTag("ConsumerGateFailure", (error) => Effect.succeed(error._tag)),
  Effect.flatMap(Console.log),
  Effect.provide(BunServices.layer),
  BunRuntime.runMain,
);
