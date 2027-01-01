import { Assert, Spy, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import { RequestMetadata as BarrelRequestMetadata } from "@confect/server";
import * as RequestMetadata from "@confect/server/RequestMetadata";
import type {
  MutationMeta,
  RequestMetadata as NativeRequestMetadata,
} from "convex/server";
import * as Effect from "effect/Effect";

export default Test.root("RequestMetadata")(function* () {
  yield* Test.suite("RequestMetadata")(function* () {
    yield* Test.fn(
      "exports the same service through the barrel and leaf module",
    )(() => {
      Assert.strictEquals(
        BarrelRequestMetadata.RequestMetadata,
        RequestMetadata.RequestMetadata,
      );
      expectTypeOf<RequestMetadata.Metadata>().toEqualTypeOf<NativeRequestMetadata>();
    });

    yield* Test.test(
      "reads native payloads lazily and freshly with the original receiver",
    )(function* () {
      const first: NativeRequestMetadata = {
        ip: null,
        userAgent: null,
        requestId: "scheduled-request",
        scheduledFunctionId: "scheduled-function",
        authToken: null,
      };
      const second: NativeRequestMetadata = {
        ip: "192.0.2.1",
        userAgent: "test-client",
        requestId: "http-request",
        scheduledFunctionId: null,
        authToken: null,
      };
      const getRequestMetadata: MutationMeta["getRequestMetadata"] = Spy.make(
        function (this: unknown) {
          Assert.strictEquals(this, meta);
          return Promise.resolve(
            Spy.calls(getRequestMetadata).length === 0 ? first : second,
          );
        },
      );
      const meta = { getRequestMetadata } satisfies Pick<
        MutationMeta,
        "getRequestMetadata"
      >;
      const layer = RequestMetadata.layer(meta);

      Assert.strictEquals(Spy.calls(getRequestMetadata).length, 0);

      const services = yield* Layer.build(layer);
      const metadata = Context.get(services, RequestMetadata.RequestMetadata);
      const get = metadata.get();

      expectTypeOf(get).toEqualTypeOf<Effect.Effect<NativeRequestMetadata>>();
      Assert.strictEquals(Spy.calls(getRequestMetadata).length, 0);
      const getResult = yield* get;
      Assert.strictEquals(getResult, first);
      const getResult2 = yield* get;
      Assert.strictEquals(getResult2, second);
      Assert.strictEquals(Spy.calls(getRequestMetadata).length, 2);
    });

    yield* Test.test("preserves rejected native promises as defects")(
      function* () {
        const failure = new Error("Request metadata unavailable");
        const meta = {
          getRequestMetadata: () => Promise.reject(failure),
        } satisfies Pick<MutationMeta, "getRequestMetadata">;

        const services = yield* Layer.build(RequestMetadata.layer(meta));
        const metadata = Context.get(services, RequestMetadata.RequestMetadata);
        const pipeResult = yield* metadata
          .get()
          .pipe(Effect.catchDefect(Effect.succeed));
        Assert.strictEquals(pipeResult, failure);
      },
    );
  });
});
