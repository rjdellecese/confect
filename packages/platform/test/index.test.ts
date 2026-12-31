import type { ConvexEventLog, DeploymentApi } from "@confect/platform";
import { expectTypeOf, it } from "@effect/vitest";

it("exposes delivered log events as a union discriminated by topic", () => {
  expectTypeOf<{
    topic: "verification";
    timestamp: number;
    message: string;
  }>().toExtend<ConvexEventLog>();
  expectTypeOf<
    Extract<ConvexEventLog, { topic: "verification" }>["message"]
  >().toBeString();
  expectTypeOf<{ topic: "verification" }>().not.toExtend<ConvexEventLog>();
});

it("covers the V2 webhook topics and their concurrency and egress fields", () => {
  expectTypeOf<ConvexEventLog["topic"]>().toEqualTypeOf<
    Exclude<DeploymentApi.LogTopic, "exception">
  >();
  type Counts = { readonly num_running: number; readonly num_queued: number };
  expectTypeOf<
    Extract<ConvexEventLog, { topic: "concurrency_stats" }>
  >().toEqualTypeOf<{
    readonly topic: "concurrency_stats";
    readonly timestamp: number;
    readonly query: Counts;
    readonly mutation: Counts;
    readonly action: Counts;
    readonly node_action: Counts;
    readonly http_action: Counts;
  }>();
  expectTypeOf<
    Extract<ConvexEventLog, { topic: "log_stream_egress" }>
  >().toEqualTypeOf<{
    readonly topic: "log_stream_egress";
    readonly timestamp: number;
    readonly egress_bytes: number;
  }>();
});
