import { Assert, Spy, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import { ExecutionMetadata as BarrelExecutionMetadata } from "@confect/server";
import * as ExecutionMetadata from "@confect/server/ExecutionMetadata";
import type {
  DeploymentMetadata,
  FunctionMetadata,
  QueryMeta,
} from "convex/server";
import * as Effect from "effect/Effect";

export default Test.root("ExecutionMetadata")(function* () {
  yield* Test.suite("ExecutionMetadata")(function* () {
    yield* Test.fn(
      "exports the same service through the barrel and leaf module",
    )(() => {
      Assert.strictEquals(
        BarrelExecutionMetadata.ExecutionMetadata,
        ExecutionMetadata.ExecutionMetadata,
      );
      expectTypeOf<ExecutionMetadata.FunctionMetadata>().toEqualTypeOf<FunctionMetadata>();
      expectTypeOf<ExecutionMetadata.DeploymentMetadata>().toEqualTypeOf<DeploymentMetadata>();
    });

    yield* Test.test(
      "reads native payloads lazily and freshly with the original receiver",
    )(function* () {
      const firstFunction: FunctionMetadata = {
        name: "messages:list",
        componentPath: "",
        type: "query",
        visibility: "public",
      };
      const nextFunction: FunctionMetadata = {
        ...firstFunction,
        name: "messages:get",
      };
      const firstDeployment: DeploymentMetadata = {
        name: "local-test",
        region: null,
        class: "s16",
      };
      const nextDeployment: DeploymentMetadata = {
        name: "test-deployment",
        region: "aws-us-east-1",
        class: "d1024",
      };
      const getFunctionMetadata: QueryMeta["getFunctionMetadata"] = Spy.make(
        function (this: unknown) {
          Assert.strictEquals(this, meta);
          return Promise.resolve(
            Spy.calls(getFunctionMetadata).length === 0
              ? firstFunction
              : nextFunction,
          );
        },
      );
      const getDeploymentMetadata: QueryMeta["getDeploymentMetadata"] =
        Spy.make(function (this: unknown) {
          Assert.strictEquals(this, meta);
          return Promise.resolve(
            Spy.calls(getDeploymentMetadata).length === 0
              ? firstDeployment
              : nextDeployment,
          );
        });
      const meta = {
        getFunctionMetadata,
        getDeploymentMetadata,
      } satisfies Pick<
        QueryMeta,
        "getFunctionMetadata" | "getDeploymentMetadata"
      >;
      const layer = ExecutionMetadata.layer(meta);

      Assert.strictEquals(Spy.calls(getFunctionMetadata).length, 0);
      Assert.strictEquals(Spy.calls(getDeploymentMetadata).length, 0);

      const services = yield* Layer.build(layer);
      const metadata = Context.get(
        services,
        ExecutionMetadata.ExecutionMetadata,
      );
      const getFunction = metadata.getFunction();
      const getDeployment = metadata.getDeployment();

      expectTypeOf(getFunction).toEqualTypeOf<
        Effect.Effect<FunctionMetadata>
      >();
      expectTypeOf(getDeployment).toEqualTypeOf<
        Effect.Effect<DeploymentMetadata>
      >();
      Assert.strictEquals(Spy.calls(getFunctionMetadata).length, 0);
      Assert.strictEquals(Spy.calls(getDeploymentMetadata).length, 0);
      const getFunctionResult = yield* getFunction;
      Assert.strictEquals(getFunctionResult, firstFunction);
      const getFunctionResult2 = yield* getFunction;
      Assert.strictEquals(getFunctionResult2, nextFunction);
      const getDeploymentResult = yield* getDeployment;
      Assert.strictEquals(getDeploymentResult, firstDeployment);
      const getDeploymentResult2 = yield* getDeployment;
      Assert.strictEquals(getDeploymentResult2, nextDeployment);
      Assert.strictEquals(Spy.calls(getFunctionMetadata).length, 2);
      Assert.strictEquals(Spy.calls(getDeploymentMetadata).length, 2);
    });

    yield* Test.test("preserves rejected native promises as defects")(
      function* () {
        const functionFailure = new Error("Function metadata unavailable");
        const deploymentFailure = new Error("Deployment metadata unavailable");
        const meta = {
          getFunctionMetadata: () => Promise.reject(functionFailure),
          getDeploymentMetadata: () => Promise.reject(deploymentFailure),
        } satisfies Pick<
          QueryMeta,
          "getFunctionMetadata" | "getDeploymentMetadata"
        >;

        const services = yield* Layer.build(ExecutionMetadata.layer(meta));
        const metadata = Context.get(
          services,
          ExecutionMetadata.ExecutionMetadata,
        );
        const pipeResult = yield* metadata
          .getFunction()
          .pipe(Effect.catchDefect(Effect.succeed));
        Assert.strictEquals(pipeResult, functionFailure);
        const pipeResult2 = yield* metadata
          .getDeployment()
          .pipe(Effect.catchDefect(Effect.succeed));
        Assert.strictEquals(pipeResult2, deploymentFailure);
      },
    );
  });
});
