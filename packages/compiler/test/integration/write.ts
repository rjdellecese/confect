import {
  ConfectApp,
  ConvexApp,
  ConvexModules,
  Project,
} from "@confect/compiler";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";

await Effect.runPromise(
  Project.discover(process.argv[2]).pipe(
    Effect.flatMap(ConfectApp.fromProject),
    Effect.flatMap((confectApp) =>
      Effect.fromResult(ConvexApp.fromConfectApp(confectApp)),
    ),
    Effect.map(ConvexModules.fromConvexApp),
    Effect.flatMap(ConvexModules.write),
    Effect.provide(NodeServices.layer),
  ),
);
