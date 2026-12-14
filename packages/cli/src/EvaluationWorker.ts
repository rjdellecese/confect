import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeWorkerRunner from "@effect/platform-node/NodeWorkerRunner";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as References from "effect/References";
import * as RpcServer from "effect/rpc/RpcServer";
import * as esbuild from "esbuild";
import { ConfectDirectory } from "./ConfectDirectory";
import { ConvexDirectory } from "./ConvexDirectory";
import type { RequestContext } from "./Evaluation";
import { catchAsEvaluationError, requests } from "./Evaluation";
import { validateImplFiles } from "./LeafModule";
import { ProjectRoot } from "./ProjectRoot";
import {
  generateWithSnapshot,
  loadPreviousFunctionPaths,
  updateDeclarations,
} from "./confect/codegen";

const evaluate = <A, E, R>(
  requestContext: RequestContext,
  effect: Effect.Effect<A, E, R>,
) =>
  effect.pipe(
    Effect.provideService(
      References.MinimumLogLevel,
      requestContext.minimumLogLevel,
    ),
    Effect.provideService(ProjectRoot, {
      get: Effect.succeed(requestContext.projectRoot),
    }),
    Effect.provideService(ConfectDirectory, {
      get: Effect.succeed(requestContext.confectDirectory),
    }),
    Effect.provideService(ConvexDirectory, {
      get: Effect.succeed(requestContext.convexDirectory),
      component: requestContext.component,
    }),
    catchAsEvaluationError,
  );

const handlers = requests.toLayer({
  Previous: (requestContext) =>
    evaluate(requestContext, loadPreviousFunctionPaths),
  Generate: (requestContext) =>
    evaluate(
      requestContext,
      generateWithSnapshot.pipe(Effect.map(({ snapshot }) => snapshot)),
    ),
  Validate: (request) => evaluate(request, validateImplFiles(request.paths)),
  Update: (request) =>
    evaluate(
      request,
      updateDeclarations(request.snapshot, request.declarations, request.paths),
    ),
});

RpcServer.layer(requests).pipe(
  Layer.provide(handlers),
  Layer.provide(NodeServices.layer),
  Layer.provide(
    RpcServer.layerProtocolWorkerRunner.pipe(
      Layer.provide(NodeWorkerRunner.layer),
    ),
  ),
  Layer.launch,
  Effect.ensuring(Effect.promise(() => esbuild.stop())),
  NodeRuntime.runMain,
);
