import * as Result from "effect/Result";
import * as String from "effect/String";
import * as FunctionSpec from "@confect/core/FunctionSpec";
import * as SchemaToValidator from "@confect/core/SchemaToValidator";
import * as FunctionRegistryItem from "@confect/server/FunctionRegistryItem";
import * as RegisteredConvexFunction from "@confect/server/RegisteredConvexFunction";
import {
  afterEach,
  assert,
  describe,
  expect,
  expectTypeOf,
  it,
} from "@effect/vitest";
import * as Convex from "convex/server";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { vi } from "vitest";
import { convexDeploymentExport } from "./convexDeploymentExport";

afterEach(() => vi.restoreAllMocks());

const handler = () => Effect.succeed("ok");
const forwardedHandler = () => Promise.resolve("forwarded");

vi.mock("convex/server", (importOriginal) =>
  importOriginal<typeof Convex>().then((original) => ({
    ...original,
    queryGeneric: vi.fn<typeof original.queryGeneric>(original.queryGeneric),
    internalQueryGeneric: vi.fn<typeof original.internalQueryGeneric>(
      original.internalQueryGeneric,
    ),
    mutationGeneric: vi.fn<typeof original.mutationGeneric>(
      original.mutationGeneric,
    ),
    internalMutationGeneric: vi.fn<typeof original.internalMutationGeneric>(
      original.internalMutationGeneric,
    ),
    actionGeneric: vi.fn<typeof original.actionGeneric>(original.actionGeneric),
    internalActionGeneric: vi.fn<typeof original.internalActionGeneric>(
      original.internalActionGeneric,
    ),
  })),
);

describe("make", () => {
  it("limits preparation to the six isolate registration kinds", () => {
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
  });
  const options = {
    name: "get",
    args: () => ({ value: Schema.String }),
    returns: () => Schema.String,
  };
  it.each([
    {
      name: "public query",
      spec: FunctionSpec.publicQuery(options),
      register: Convex.queryGeneric,
    },
    {
      name: "internal query",
      spec: FunctionSpec.internalQuery(options),
      register: Convex.internalQueryGeneric,
    },
    {
      name: "public mutation",
      spec: FunctionSpec.publicMutation(options),
      register: Convex.mutationGeneric,
    },
    {
      name: "internal mutation",
      spec: FunctionSpec.internalMutation(options),
      register: Convex.internalMutationGeneric,
    },
    {
      name: "public action",
      spec: FunctionSpec.publicAction(options),
      register: Convex.actionGeneric,
    },
    {
      name: "internal action",
      spec: FunctionSpec.internalAction(options),
      register: Convex.internalActionGeneric,
    },
  ])(
    "prepares a closed definition and registers a $name handler",
    ({ spec, register }) => {
      const item = FunctionRegistryItem.make({
        functionSpec: spec,
        groupMiddlewareAttachments: [],
        handler,
      });
      assert(item._tag === "Confect");
      const compileArgs = vi.spyOn(SchemaToValidator, "compileArgsSchema");
      const compileReturns = vi.spyOn(
        SchemaToValidator,
        "compileReturnsSchema",
      );
      const registration = vi.mocked(register);
      registration.mockClear();
      const prepared = RegisteredConvexFunction.prepare([], item);
      expect(registration).not.toHaveBeenCalled();
      expect(String.toLowerCase(prepared._tag)).toBe(
        `${spec.functionVisibility}${spec.runtimeAndFunctionType.functionType}`,
      );
      const registered = RegisteredConvexFunction.register({
        ...prepared,
        handler: forwardedHandler,
      });
      expect(compileArgs).not.toHaveBeenCalled();
      expect(compileReturns).not.toHaveBeenCalled();
      expect(registration).toHaveBeenCalledOnce();
      const [preparedCall] = registration.mock.calls;
      assert(preparedCall);
      const boundary = preparedCall[0];
      assert(typeof boundary !== "function");
      expect(Object.is(boundary, prepared)).toBe(false);
      expect(boundary.handler).toBe(forwardedHandler);
      expect(Object.getOwnPropertyDescriptor(boundary, "args")).toMatchObject({
        get: expect.any(Function),
      });
      expect(
        Object.getOwnPropertyDescriptor(boundary, "returns"),
      ).toMatchObject({
        get: expect.any(Function),
      });
      const argsJson = convexDeploymentExport(registered, "exportArgs");
      expect(compileArgs).toHaveBeenCalledOnce();
      expect(compileReturns).not.toHaveBeenCalled();
      const returnsJson = convexDeploymentExport(registered, "exportReturns");
      expect(compileReturns).toHaveBeenCalledOnce();
      expect(convexDeploymentExport(registered, "exportArgs")).toBe(argsJson);
      expect(convexDeploymentExport(registered, "exportReturns")).toBe(
        returnsJson,
      );
      expect(compileArgs).toHaveBeenCalledOnce();
      expect(compileReturns).toHaveBeenCalledOnce();
      expect(
        Schema.decodeResult(Schema.fromJsonString(Schema.Unknown))(
          argsJson,
        ).pipe(Result.getOrThrow),
      ).toEqual({
        type: "object",
        value: { value: { fieldType: { type: "string" }, optional: false } },
      });
      expect(
        Schema.decodeResult(Schema.fromJsonString(Schema.Unknown))(
          returnsJson,
        ).pipe(Result.getOrThrow),
      ).toEqual({ type: "string" });
      registration.mockClear();
      RegisteredConvexFunction.make([], item);
      expect(registration).toHaveBeenCalledOnce();
      const [call] = registration.mock.calls;
      assert(call);
      const [definition] = call;
      assert(typeof definition !== "function");
      expect(definition.args).toEqual(prepared.args());
      expect(definition.returns).toEqual(prepared.returns());
      expect(item.handler).toBe(handler);
    },
  );
});
