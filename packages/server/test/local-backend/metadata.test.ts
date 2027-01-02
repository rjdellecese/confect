import * as Layer from "effect/Layer";
import { Ref } from "@confect/core";
import { Assert, Test } from "effect/testing";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import refs from "confect-local-backend/refs";
import * as LocalBackend from "confect-local-backend/LocalBackend";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Path from "effect/Path";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";

const invokeAs = Effect.fn("metadata.invokeAs")(function* <
  R extends Ref.AnyPublicQuery | Ref.AnyPublicMutation,
>(subject: string | null, ref: R, args: Ref.Args<R>) {
  const spawner = yield* ChildProcessSpawner;
  const path = yield* Path.Path;
  const encodedArgs = yield* Ref.encodeArgs(ref, args);
  const argsJson = yield* Schema.encodeEffect(
    Schema.fromJsonString(Schema.Unknown),
  )(encodedArgs);
  const identityJson = yield* Schema.encodeEffect(
    Schema.fromJsonString(
      Schema.Struct({ subject: Schema.NullOr(Schema.String) }),
    ),
  )({ subject });
  const output = yield* spawner.string(
    ChildProcess.make(
      "pnpm",
      [
        "convex",
        "run",
        Ref.getConvexFunctionName(ref),
        argsJson,
        ...(subject === null ? [] : ["--identity", identityJson]),
      ],
      {
        cwd: path.resolve(
          import.meta.dirname,
          "../../../../tools/local-backend/fixtures",
        ),
        extendEnv: true,
        env: { CONVEX_AGENT_MODE: "anonymous" },
      },
    ),
  );
  const result = yield* Schema.decodeEffect(
    Schema.fromJsonString(Schema.Unknown),
  )(output);
  return yield* Ref.decodeReturns(ref, result);
});

const contextMetadataLayer = Layer.mergeAll(
  LocalBackend.layer,
  NodeServices.layer,
  FetchHttpClient.layer,
);

export default Test.root("metadata")(function* () {
  yield* Test.suite({
    label: "context metadata",
    shared: contextMetadataLayer,
  })(function* () {
    yield* Test.test({
      label:
        "keeps auth and transactions invocation-local in reused V8 contexts",
      timeout: "120 seconds",
    })(function* () {
      const { client } = yield* LocalBackend.LocalBackend;
      const functions = refs.public.groups.contextReuse;
      const caseId = "context-reuse";
      yield* Ref.runWithCodec(
        refs.public.groups.transactions.seed,
        { caseId, count: 0 },
        (ref, args) => client.mutation(ref, args),
      );
      const subjects = ["alice", "bob", null] as const;
      const warmQuerySubjects = new Set<string | null>();
      const warmMutationSubjects = new Set<string | null>();
      const calls = new Map<number, string | null>();
      let previousValues: ReadonlyArray<string> = [];

      for (let nonce = 0; nonce < 18; nonce++) {
        const subject = subjects[nonce % subjects.length] ?? null;
        const value = `${subject ?? "anonymous"}-${nonce}`;
        const mutation = yield* invokeAs(subject, functions.write, {
          caseId,
          nonce,
          value,
        });
        Assert.strictEquals(mutation.subject, subject);
        Assert.strictEquals(mutation.functionType, "mutation");
        Assert.equals(mutation.previousValues, previousValues);
        Assert.equals(mutation.values, [value]);

        const query = yield* invokeAs(subject, functions.read, {
          caseId,
          nonce,
        });
        Assert.strictEquals(query.subject, subject);
        Assert.strictEquals(query.functionType, "query");
        Assert.equals(query.values, [value]);

        for (const [result, warmSubjects] of [
          [mutation, warmMutationSubjects],
          [query, warmQuerySubjects],
        ] as const) {
          const previous = result.previousInvocation;
          if (previous !== null && calls.has(previous.nonce)) {
            Assert.strictEquals(previous.subject, calls.get(previous.nonce));
            if (previous.subject !== subject) {
              warmSubjects.add(subject);
            }
          }
        }
        calls.set(nonce, subject);
        previousValues = [value];
        if (warmQuerySubjects.size === 3 && warmMutationSubjects.size === 3) {
          break;
        }
      }

      Assert.equals(warmQuerySubjects, new Set(subjects));
      Assert.equals(warmMutationSubjects, new Set(subjects));
    });

    yield* Test.test("provides execution metadata and metrics in queries")(
      function* () {
        const { client } = yield* LocalBackend.LocalBackend;
        const metadata = yield* Ref.runWithCodec(
          refs.public.groups.metadata.queryMetadata,
          {},
          (ref, args) => client.query(ref, args),
        );

        Assert.strictEquals(
          metadata.functionName,
          "groups/metadata:queryMetadata",
        );
        Assert.strictEquals(metadata.functionType, "query");
        Assert.notStrictEquals(metadata.deploymentName, "");
        Assert.greaterThan(metadata.remainingReads, 0);
        Assert.strictEquals(typeof metadata.snapshotTs, "bigint");
        Assert.isTrue(metadata.snapshotTs > 0n);
        Assert.strictEquals(metadata.repeatedSnapshotTs, metadata.snapshotTs);
      },
    );

    yield* Test.test("provides all three services in mutations")(function* () {
      const { client } = yield* LocalBackend.LocalBackend;
      const metadata = yield* Ref.runWithCodec(
        refs.public.groups.metadata.mutationMetadata,
        {},
        (ref, args) => client.mutation(ref, args),
      );

      Assert.strictEquals(
        metadata.functionName,
        "groups/metadata:mutationMetadata",
      );
      Assert.strictEquals(metadata.functionType, "mutation");
      Assert.notStrictEquals(metadata.deploymentName, "");
      Assert.notStrictEquals(metadata.requestId, "");
      Assert.greaterThan(metadata.remainingWrites, 0);
      Assert.strictEquals(typeof metadata.snapshotTs, "bigint");
      Assert.isTrue(metadata.snapshotTs > 0n);
      Assert.strictEquals(metadata.repeatedSnapshotTs, metadata.snapshotTs);
      Assert.strictEquals(metadata.nestedQueryTs, metadata.snapshotTs);
      Assert.strictEquals(metadata.nestedMutationTs, metadata.snapshotTs);
      Assert.strictEquals(
        metadata.nestedMutationAfterWriteTs,
        metadata.snapshotTs,
      );
      Assert.isTrue(metadata.staleQueryTs <= metadata.snapshotTs);
    });

    yield* Test.test("binds action metadata to each invocation")(function* () {
      const { client } = yield* LocalBackend.LocalBackend;
      const invoke = Ref.runWithCodec(
        refs.public.groups.metadata.actionMetadata,
        {},
        (ref, args) => client.action(ref, args),
      );
      const first = yield* invoke;
      const second = yield* invoke;

      Assert.strictEquals(first.functionName, "groups/metadata:actionMetadata");
      Assert.strictEquals(first.functionType, "action");
      Assert.notStrictEquals(first.deploymentName, "");
      Assert.notStrictEquals(first.requestId, "");
      Assert.notStrictEquals(first.requestId, second.requestId);
    });

    yield* Test.test("provides metadata in Node actions")(function* () {
      const { client } = yield* LocalBackend.LocalBackend;
      const metadata = yield* Ref.runWithCodec(
        refs.public.metadataNode.metadata,
        {},
        (ref, args) => client.action(ref, args),
      );

      Assert.strictEquals(metadata.functionName, "metadataNode:metadata");
      Assert.strictEquals(metadata.functionType, "action");
      Assert.notStrictEquals(metadata.deploymentName, "");
      Assert.notStrictEquals(metadata.requestId, "");
    });

    yield* Test.test("provides metadata in HTTP handlers")(function* () {
      const response = yield* HttpClient.get(
        "http://127.0.0.1:3211/context-metadata",
      );

      Assert.strictEquals(response.status, 200);
      const jsonResult = yield* response.json;
      Assert.isObject(jsonResult);
      Assert.isString(jsonResult.functionName);
      Assert.isString(jsonResult.deploymentName);
      Assert.isString(jsonResult.requestId);
      Assert.sameMembers(Record.keys(jsonResult), [
        "functionName",
        "deploymentName",
        "requestId",
      ]);
    });
  });
});
