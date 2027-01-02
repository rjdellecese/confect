import { Assert, Spy, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import * as Result from "effect/Result";
import * as String from "effect/String";
import * as FunctionSpec from "@confect/core/FunctionSpec";
import {
  compileArgsSchema as compileArgs,
  compileReturnsSchema as compileReturns,
} from "./SchemaToValidator";
import * as FunctionRegistryItem from "@confect/server/FunctionRegistryItem";
import * as RegisteredConvexFunction from "@confect/server/RegisteredConvexFunction";
import * as Convex from "./ConvexServer";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { convexDeploymentExport } from "./convexDeploymentExport";

const handler = () => Effect.succeed("ok");
const forwardedHandler = () => Promise.resolve("forwarded");

export default Test.root("RegisteredConvexFunction")(function* () {
  yield* Test.suite("make")(function* () {
    yield* Test.fn("limits preparation to the six isolate registration kinds")(
      () => {
        expectTypeOf<
          ReturnType<typeof RegisteredConvexFunction.prepare>["_tag"]
        >().toEqualTypeOf<
          | "PublicQuery"
          | "InternalQuery"
          | "PublicMutation"
          | "InternalMutation"
          | "PublicAction"
          | "InternalAction"
        >();
        expectTypeOf<
          Parameters<typeof RegisteredConvexFunction.make>["length"]
        >().toEqualTypeOf<2 | 3>();
      },
    );
    const options = {
      name: "get",
      args: () => ({ value: Schema.String }),
      returns: () => Schema.String,
    };
    for (const { name, spec, register, registration } of [
      {
        name: "public query",
        spec: FunctionSpec.publicQuery(options),
        register: Convex.queryGeneric,
        registration: () => Spy.args(Convex.queryGeneric),
      },
      {
        name: "internal query",
        spec: FunctionSpec.internalQuery(options),
        register: Convex.internalQueryGeneric,
        registration: () => Spy.args(Convex.internalQueryGeneric),
      },
      {
        name: "public mutation",
        spec: FunctionSpec.publicMutation(options),
        register: Convex.mutationGeneric,
        registration: () => Spy.args(Convex.mutationGeneric),
      },
      {
        name: "internal mutation",
        spec: FunctionSpec.internalMutation(options),
        register: Convex.internalMutationGeneric,
        registration: () => Spy.args(Convex.internalMutationGeneric),
      },
      {
        name: "public action",
        spec: FunctionSpec.publicAction(options),
        register: Convex.actionGeneric,
        registration: () => Spy.args(Convex.actionGeneric),
      },
      {
        name: "internal action",
        spec: FunctionSpec.internalAction(options),
        register: Convex.internalActionGeneric,
        registration: () => Spy.args(Convex.internalActionGeneric),
      },
    ]) {
      yield* Test.fn(
        `prepares a closed definition and registers a ${name} handler`,
      )(() => {
        const item = FunctionRegistryItem.make({
          functionSpec: spec,
          groupMiddlewareAttachments: [],
          handler,
        });
        Assert.ok(item._tag === "Confect");
        Spy.clear(compileArgs);
        Spy.clear(compileReturns);

        Spy.clear(register);
        const prepared = RegisteredConvexFunction.prepare([], item);
        Assert.strictEquals(registration().length, 0);
        Assert.strictEquals(
          String.toLowerCase(prepared._tag),
          `${spec.functionVisibility}${spec.runtimeAndFunctionType.functionType}`,
        );
        const registered = RegisteredConvexFunction.register({
          ...prepared,
          handler: forwardedHandler,
        });
        Assert.strictEquals(Spy.calls(compileArgs).length, 0);
        Assert.strictEquals(Spy.calls(compileReturns).length, 0);
        Assert.strictEquals(registration().length, 1);
        const [preparedCall] = registration();
        Assert.ok(preparedCall);
        const boundary = preparedCall[0];
        Assert.ok(typeof boundary !== "function");
        Assert.strictEquals(Object.is(boundary, prepared), false);
        Assert.strictEquals(boundary.handler, forwardedHandler);
        Assert.strictEquals(
          typeof Object.getOwnPropertyDescriptor(boundary, "args")?.get,
          "function",
        );
        Assert.strictEquals(
          typeof Object.getOwnPropertyDescriptor(boundary, "returns")?.get,
          "function",
        );
        const argsJson = convexDeploymentExport(registered, "exportArgs");
        Assert.strictEquals(Spy.calls(compileArgs).length, 1);
        Assert.strictEquals(Spy.calls(compileReturns).length, 0);
        const returnsJson = convexDeploymentExport(registered, "exportReturns");
        Assert.strictEquals(Spy.calls(compileReturns).length, 1);
        Assert.strictEquals(
          convexDeploymentExport(registered, "exportArgs"),
          argsJson,
        );
        Assert.strictEquals(
          convexDeploymentExport(registered, "exportReturns"),
          returnsJson,
        );
        Assert.strictEquals(Spy.calls(compileArgs).length, 1);
        Assert.strictEquals(Spy.calls(compileReturns).length, 1);
        Assert.equals(
          Schema.decodeResult(Schema.fromJsonString(Schema.Unknown))(
            argsJson,
          ).pipe(Result.getOrThrow),
          {
            type: "object",
            value: {
              value: { fieldType: { type: "string" }, optional: false },
            },
          },
        );
        Assert.equals(
          Schema.decodeResult(Schema.fromJsonString(Schema.Unknown))(
            returnsJson,
          ).pipe(Result.getOrThrow),
          { type: "string" },
        );
        Spy.clear(register);
        RegisteredConvexFunction.make([], item);
        Assert.strictEquals(registration().length, 1);
        const [call] = registration();
        Assert.ok(call);
        const [definition] = call;
        Assert.ok(typeof definition !== "function");
        Assert.equals(definition.args, prepared.args());
        Assert.equals(definition.returns, prepared.returns());
        Assert.strictEquals(item.handler, handler);
      });
    }
  });
});
