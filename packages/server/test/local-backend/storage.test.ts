/**
 * End-to-end test of Confect's storage services inside Convex's real UDF
 * isolate. Convex returns storage URLs as plain strings, which the storage
 * services decode with Effect's `Schema.URLFromString`—so these only pass if
 * that string→URL decode succeeds in the isolate.
 */

import { Ref } from "@confect/core";
import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import { rejects } from "node:assert/strict";
import { Assert, Test } from "effect/testing";
import { GenericId } from "@confect/core/GenericId";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import refs from "confect-local-backend/refs";
import * as LocalBackend from "confect-local-backend/LocalBackend";

const UploadResponse = Schema.fromJsonString(
  Schema.Struct({ storageId: GenericId("_storage") }),
);

export default Test.root("storage")(function* () {
  yield* Test.suite({
    label: "Storage services inside the Convex isolate",
    shared: Layer.mergeAll(LocalBackend.layer, NodeHttpClient.layerUndici),
  })(function* () {
    yield* Test.test(
      "stores and reads Blobs in mutations with MIME and SHA256 validation",
    )(function* () {
      const { client } = yield* LocalBackend.LocalBackend;
      const storage = refs.public.groups.storage;
      for (const type of ["text/plain;charset=utf-8", ""]) {
        const stored = yield* Effect.promise(() =>
          client.mutation(Ref.getFunctionReference(storage.storeMutation), {
            text: "abc",
            type,
            sha256: "ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=",
          }),
        );
        Assert.isString(stored.storageId);
        Assert.equals(stored, {
          storageId: stored.storageId,
          text: "abc",
          type,
          size: 3,
        });
        const read = yield* Effect.promise(() =>
          client.mutation(Ref.getFunctionReference(storage.getMutation), {
            storageId: stored.storageId,
          }),
        );
        Assert.equals(read, stored);
        const actionRead = yield* Effect.promise(() =>
          client.action(Ref.getFunctionReference(storage.get), {
            storageId: stored.storageId,
          }),
        );
        Assert.strictEquals(actionRead, "abc");
        const deleted = yield* Effect.promise(() =>
          client.mutation(Ref.getFunctionReference(storage.deleteAndGet), {
            storageId: stored.storageId,
          }),
        );
        Assert.equals(deleted, {
          id: stored.storageId,
          tag: "BlobNotFoundError",
        });
        yield* Effect.promise(() =>
          rejects(
            client.mutation(Ref.getFunctionReference(storage.getMutation), {
              storageId: stored.storageId,
            }),
            /BlobNotFoundError/,
          ),
        );
        const missing = yield* Effect.promise(() =>
          client.mutation(Ref.getFunctionReference(storage.limitedFiles), {
            storageIds: [stored.storageId],
            sizes: [],
            limits: {
              filesRead: 0,
              fileReadBytes: 0,
              filesWritten: 0,
              fileWriteBytes: 0,
            },
          }),
        );
        Assert.strictEquals(missing.failures.length, 1);
        Assert.includes(missing.failures[0], "BlobNotFoundError");
        Assert.equals(missing.metrics, {
          filesRead: 0,
          fileReadBytes: 0,
          filesWritten: 0,
          fileWriteBytes: 0,
        });
      }
      yield* Effect.promise(() =>
        rejects(
          client.mutation(Ref.getFunctionReference(storage.storeMutation), {
            text: "abc",
            type: "text/plain",
            sha256: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
          }),
          /sha256 mismatch/i,
        ),
      );
    });

    yield* Test.test(
      "restores the parent's pending file after nested rollback and retains read usage",
    )(function* () {
      const { client } = yield* LocalBackend.LocalBackend;
      const storage = refs.public.groups.storage;
      const readId = yield* Effect.promise(() =>
        client.action(Ref.getFunctionReference(storage.store), {
          text: "existing",
        }),
      );
      const result = yield* Effect.promise(() =>
        client.mutation(Ref.getFunctionReference(storage.rollback), {
          readId,
        }),
      );
      Assert.equals(result.metrics, {
        filesRead: 1,
        fileReadBytes: 8,
        filesWritten: 1,
        fileWriteBytes: 6,
      });
      for (const [storageId, text] of [
        [readId, "existing"],
        [result.parentId, "parent"],
      ] as const) {
        const blob = yield* Effect.promise(() =>
          client.mutation(Ref.getFunctionReference(storage.getMutation), {
            storageId,
          }),
        );
        Assert.strictEquals(blob.text, text);
      }
      yield* Effect.promise(() =>
        rejects(
          client.mutation(Ref.getFunctionReference(storage.getMutation), {
            storageId: result.rolledBackId,
          }),
          /BlobNotFoundError/,
        ),
      );
      yield* Effect.promise(() =>
        rejects(
          client.query(Ref.getFunctionReference(storage.getUrl), {
            storageId: result.rolledBackId,
          }),
          /BlobNotFoundError/,
        ),
      );
    });

    yield* Test.test(
      "hides pending storage metadata from stale snapshots without hiding the Blob from its mutation",
    )(function* () {
      const { client } = yield* LocalBackend.LocalBackend;
      const storage = refs.public.groups.storage;
      for (const stale of [false, true]) {
        const result = yield* Effect.promise(() =>
          client.mutation(Ref.getFunctionReference(storage.staleRead), {
            stale,
          }),
        );
        Assert.strictEquals(result.text, "pending");
        if (stale) {
          Assert.isNull(result.url);
        } else {
          Assert.notNull(result.url);
          Assert.includes(result.url, "/api/storage/");
        }
        const committed = yield* Effect.promise(() =>
          client.mutation(Ref.getFunctionReference(storage.getMutation), {
            storageId: result.storageId,
          }),
        );
        Assert.strictEquals(committed.text, "pending");
      }
    });

    for (const {
      filesWritten,
      fileWriteBytes,
      sizes,
      written,
      bytes,
      error,
    } of [
      {
        filesWritten: 1,
        fileWriteBytes: 100,
        sizes: [3, 1, 1],
        written: 1,
        bytes: 3,
        error: /Too many files stored/i,
      },
      {
        filesWritten: 10,
        fileWriteBytes: 4,
        sizes: [3, 2, 2, 1],
        written: 2,
        bytes: 4,
        error: /Too large total size of the files stored/i,
      },
    ]) {
      yield* Test.test(
        `enforces nested file write limits without charging caught failures: ${filesWritten} files, ${fileWriteBytes} bytes`,
      )(function* () {
        const { client } = yield* LocalBackend.LocalBackend;
        const storage = refs.public.groups.storage;
        const result = yield* Effect.promise(() =>
          client.mutation(Ref.getFunctionReference(storage.limitedFiles), {
            sizes,
            storageIds: [],
            limits: {
              filesRead: 0,
              fileReadBytes: 0,
              filesWritten,
              fileWriteBytes,
            },
          }),
        );
        Assert.strictEquals(result.failures.length, 2);
        for (const failure of result.failures) {
          Assert.match(failure, error);
        }
        Assert.strictEquals(result.storageIds.length, written);
        Assert.equals(result.metrics, {
          filesRead: 0,
          fileReadBytes: 0,
          filesWritten: written,
          fileWriteBytes: bytes,
        });
        let committedBytes = 0;
        for (const storageId of result.storageIds) {
          const blob = yield* Effect.promise(() =>
            client.mutation(Ref.getFunctionReference(storage.getMutation), {
              storageId,
            }),
          );
          committedBytes += blob.size;
        }
        Assert.strictEquals(committedBytes, bytes);
      });
    }

    for (const { filesRead, fileReadBytes, error } of [
      { filesRead: 1, fileReadBytes: 100, error: /Too many files read/i },
      {
        filesRead: 10,
        fileReadBytes: 4,
        error: /Too large total size of the files read/i,
      },
    ]) {
      yield* Test.test(
        `counts distinct reads and rejects repeated over-budget reads: ${filesRead} files, ${fileReadBytes} bytes`,
      )(function* () {
        const { client } = yield* LocalBackend.LocalBackend;
        const storage = refs.public.groups.storage;
        const first = yield* Effect.promise(() =>
          client.mutation(Ref.getFunctionReference(storage.storeMutation), {
            text: "abcd",
            type: "text/plain",
          }),
        );
        const second = yield* Effect.promise(() =>
          client.mutation(Ref.getFunctionReference(storage.storeMutation), {
            text: "e",
            type: "text/plain",
          }),
        );
        const result = yield* Effect.promise(() =>
          client.mutation(Ref.getFunctionReference(storage.limitedFiles), {
            sizes: [],
            storageIds: [
              first.storageId,
              first.storageId,
              second.storageId,
              second.storageId,
            ],
            limits: {
              filesRead,
              fileReadBytes,
              filesWritten: 0,
              fileWriteBytes: 0,
            },
          }),
        );
        Assert.strictEquals(result.failures.length, 2);
        for (const failure of result.failures) {
          Assert.match(failure, error);
        }
        Assert.equals(result.metrics, {
          filesRead: 1,
          fileReadBytes: 4,
          filesWritten: 0,
          fileWriteBytes: 0,
        });
      });
    }

    yield* Test.test(
      "shares stored blobs across actions, queries, and mutations",
    )(function* () {
      const { client } = yield* LocalBackend.LocalBackend;
      const storage = refs.public.groups.storage;
      const text = "stored through the unified service";
      const storageId = yield* Effect.promise(() =>
        client.action(Ref.getFunctionReference(storage.store), { text }),
      );
      const contents = yield* Effect.promise(() =>
        client.action(Ref.getFunctionReference(storage.get), { storageId }),
      );
      Assert.strictEquals(contents, text);
      const url = yield* Effect.promise(() =>
        client.query(Ref.getFunctionReference(storage.getUrl), { storageId }),
      );
      Assert.includes(new URL(url).pathname, "/api/storage/");
      const pipeResult = yield* HttpClient.get(url).pipe(
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.flatMap((response) => response.text),
      );
      Assert.strictEquals(pipeResult, text);
      const promiseResult = yield* Effect.promise(() =>
        client.mutation(Ref.getFunctionReference(storage.deleteBlob), {
          storageId,
        }),
      );
      Assert.isNull(promiseResult);
      yield* Effect.promise(() =>
        rejects(
          client.query(Ref.getFunctionReference(storage.getUrl), { storageId }),
          /BlobNotFoundError/,
        ),
      );
      yield* Effect.promise(() =>
        rejects(
          client.action(Ref.getFunctionReference(storage.get), { storageId }),
          /BlobNotFoundError/,
        ),
      );
    });

    yield* Test.test({
      label:
        "generateUploadUrl decodes the isolate's string URL, and getUrl resolves an uploaded blob",
      timeout: "60 seconds",
    })(function* () {
      const { client } = yield* LocalBackend.LocalBackend;

      const uploadUrl = yield* Effect.promise(() =>
        client.mutation(
          Ref.getFunctionReference(
            refs.public.groups.storage.generateUploadUrl,
          ),
          {},
        ),
      );
      Assert.includes(new URL(uploadUrl).pathname, "/api/storage/upload");

      const uploadResponseBody = yield* HttpClient.post(uploadUrl, {
        body: HttpBody.text("hello, storage"),
        headers: { "Content-Type": "text/plain" },
      }).pipe(
        Effect.flatMap(HttpClientResponse.filterStatusOk),
        Effect.flatMap((response) => response.text),
      );
      const { storageId } =
        yield* Schema.decodeEffect(UploadResponse)(uploadResponseBody);

      const blobUrl = yield* Effect.promise(() =>
        client.query(
          Ref.getFunctionReference(refs.public.groups.storage.getUrl),
          { storageId },
        ),
      );
      Assert.includes(new URL(blobUrl).pathname, "/api/storage/");
    });
  });
});
