import { Assert, Spy, Test } from "effect/testing";
import { expectTypeOf } from "expect-type";
import * as Context from "effect/Context";
import * as Storage from "@confect/server/Storage";
import { BlobNotFoundError } from "@confect/server/BlobNotFoundError";
import * as StorageActionWriter from "@confect/server/StorageActionWriter";
import * as StorageReader from "@confect/server/StorageReader";
import * as StorageWriter from "@confect/server/StorageWriter";
import type { StorageActionWriter as ConvexStorageActionWriter } from "convex/server";
import { GenericId } from "@confect/core/GenericId";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

const storageId = GenericId("_storage").make("storage-id");
const blobUrl = "https://example.com/storage/blob";
const uploadUrl = "https://example.com/storage/upload";

const makeNativeStorage = (
  overrides: Partial<ConvexStorageActionWriter> = {},
) => {
  const native = {
    getUrl: Spy.make<ConvexStorageActionWriter["getUrl"]>(function (
      this: unknown,
      id: GenericId<"_storage">,
    ) {
      Assert.strictEquals(this, native);
      return overrides.getUrl?.(id) ?? Promise.resolve(blobUrl);
    }),
    getMetadata: () => Promise.resolve(null),
    generateUploadUrl: Spy.make(function (this: unknown) {
      Assert.strictEquals(this, native);
      return overrides.generateUploadUrl?.() ?? Promise.resolve(uploadUrl);
    }),
    delete: Spy.make<ConvexStorageActionWriter["delete"]>(function (
      this: unknown,
      id: GenericId<"_storage">,
    ) {
      Assert.strictEquals(this, native);
      return overrides.delete?.(id) ?? Promise.resolve();
    }),
    get: Spy.make<ConvexStorageActionWriter["get"]>(function (
      this: unknown,
      id: GenericId<"_storage">,
    ) {
      Assert.strictEquals(this, native);
      return overrides.get?.(id) ?? Promise.resolve(new Blob(["stored"]));
    }),
    store: Spy.make<ConvexStorageActionWriter["store"]>(function (
      this: unknown,
      blob,
      options,
    ) {
      Assert.strictEquals(this, native);
      return overrides.store?.(blob, options) ?? Promise.resolve(storageId);
    }),
  } satisfies ConvexStorageActionWriter;
  return native;
};

export default Test.root("Storage")(function* () {
  yield* Test.suite("Storage")(function* () {
    yield* Test.test(
      "reads URLs with only the reader layer and retains the legacy reader",
    )(function* () {
      let reads = 0;
      const native = makeNativeStorage({
        getUrl: () =>
          Promise.resolve(++reads === 2 ? `${blobUrl}/fresh` : blobUrl),
      });
      const original = { ...native };

      const services = yield* Layer.build(Storage.layer(native));
      const storage = Context.get(services, Storage.Storage);
      const legacy = Context.get(services, StorageReader.StorageReader);
      const read = storage.getUrl(storageId);

      expectTypeOf(read).toEqualTypeOf<Effect.Effect<URL, BlobNotFoundError>>();
      Assert.strictEquals(Spy.calls(native.getUrl).length, 0);
      Assert.strictEquals((yield* read).href, blobUrl);

      Assert.strictEquals((yield* read).href, `${blobUrl}/fresh`);
      Assert.strictEquals((yield* legacy.getUrl(storageId)).href, blobUrl);
      Assert.equals(Spy.args(native.getUrl), [
        [storageId],
        [storageId],
        [storageId],
      ]);
      Assert.strictEquals(Spy.calls(native.getUrl).length, 3);
      Assert.equals(native, original);
      Assert.strictEquals(Spy.calls(native.generateUploadUrl).length, 0);
    });

    yield* Test.test("defers writer lookup until each operation executes")(
      function* () {
        const reader = makeNativeStorage();
        const first = makeNativeStorage();
        const second = makeNativeStorage({
          generateUploadUrl: () => Promise.resolve(`${uploadUrl}/second`),
        });

        const storageServices = yield* Layer.build(Storage.layer(reader));
        const storage = Context.get(storageServices, Storage.Storage);
        const upload = storage.generateUploadUrl;
        const remove = storage.delete(storageId);

        expectTypeOf(upload).toEqualTypeOf<
          Effect.Effect<URL, never, StorageWriter.StorageWriter>
        >();
        expectTypeOf(remove).toEqualTypeOf<
          Effect.Effect<void, BlobNotFoundError, StorageWriter.StorageWriter>
        >();
        Assert.strictEquals(Spy.calls(first.generateUploadUrl).length, 0);
        Assert.strictEquals(Spy.calls(first.delete).length, 0);
        const firstWriter = yield* Layer.build(StorageWriter.layer(first));
        const secondWriter = yield* Layer.build(StorageWriter.layer(second));
        const firstUrl = yield* upload.pipe(Effect.provideContext(firstWriter));
        const secondUrl = yield* upload.pipe(
          Effect.provideContext(secondWriter),
        );
        Assert.strictEquals(firstUrl.href, uploadUrl);
        Assert.strictEquals(secondUrl.href, `${uploadUrl}/second`);
        yield* remove.pipe(Effect.provideContext(firstWriter));
        yield* remove.pipe(Effect.provideContext(secondWriter));
        Assert.strictEquals(Spy.calls(first.generateUploadUrl).length, 1);
        Assert.strictEquals(Spy.calls(second.generateUploadUrl).length, 1);
        Assert.equals(Spy.args(first.delete), [[storageId]]);
        Assert.equals(Spy.args(second.delete), [[storageId]]);
        Assert.strictEquals(Spy.calls(first.delete).length, 1);
        Assert.strictEquals(Spy.calls(reader.generateUploadUrl).length, 0);
        Assert.strictEquals(Spy.calls(reader.delete).length, 0);
      },
    );

    yield* Test.test(
      "defers action capabilities and preserves blob and option identities",
    )(function* () {
      const reader = makeNativeStorage();

      const blob = new Blob(["input"], { type: "text/plain" });
      const options = { sha256: "digest" };
      const firstBlob = new Blob(["first"]);
      const secondBlob = new Blob(["second"]);
      const first = makeNativeStorage({
        get: () => Promise.resolve(firstBlob),
      });
      const second = makeNativeStorage({
        get: () => Promise.resolve(secondBlob),
      });

      const storageServices = yield* Layer.build(Storage.layer(reader));
      const storage = Context.get(storageServices, Storage.Storage);
      const get = storage.get(storageId);
      const store = storage.store(blob, options);
      const storeWithoutOptions = storage.store(blob);

      expectTypeOf(get).toEqualTypeOf<
        Effect.Effect<
          Blob,
          BlobNotFoundError,
          StorageActionWriter.StorageActionWriter
        >
      >();
      expectTypeOf(store).toEqualTypeOf<
        Effect.Effect<
          GenericId<"_storage">,
          never,
          StorageActionWriter.StorageActionWriter
        >
      >();
      Assert.strictEquals(Spy.calls(first.get).length, 0);
      Assert.strictEquals(Spy.calls(first.store).length, 0);
      const firstWriter = yield* Layer.build(StorageActionWriter.layer(first));
      const secondWriter = yield* Layer.build(
        StorageActionWriter.layer(second),
      );
      const firstRead = yield* get.pipe(Effect.provideContext(firstWriter));
      const secondRead = yield* get.pipe(Effect.provideContext(secondWriter));
      Assert.strictEquals(firstRead, firstBlob);
      Assert.strictEquals(secondRead, secondBlob);
      const firstId = yield* store.pipe(Effect.provideContext(firstWriter));
      const secondId = yield* store.pipe(Effect.provideContext(secondWriter));
      Assert.strictEquals(firstId, storageId);
      Assert.strictEquals(secondId, storageId);
      yield* storeWithoutOptions.pipe(Effect.provideContext(firstWriter));
      Assert.equals(Spy.args(first.store), [
        [blob, options],
        [blob, undefined],
      ]);
      Assert.strictEquals(Spy.args(first.store)[0]?.[0], blob);
      Assert.strictEquals(Spy.args(first.store)[0]?.[1], options);
      Assert.equals(Spy.args(second.store), [[blob, options]]);
      Assert.strictEquals(Spy.calls(first.get).length, 1);
      Assert.strictEquals(Spy.calls(first.store).length, 2);
      Assert.equals(options, { sha256: "digest" });
      const promiseResult = yield* Effect.promise(() => blob.text());
      Assert.strictEquals(promiseResult, "input");
      Assert.strictEquals(blob.type, "text/plain");
      Assert.strictEquals(Spy.calls(reader.get).length, 0);
      Assert.strictEquals(Spy.calls(reader.store).length, 0);
    });

    yield* Test.test(
      "maps missing URLs, missing blobs, and rejected deletes to the requested ID",
    )(function* () {
      const native = makeNativeStorage({
        getUrl: () => Promise.resolve(null),
        get: () => Promise.resolve(null),
        delete: () => Promise.reject(new Error("missing")),
      });

      yield* Effect.gen(function* () {
        const storage = yield* Storage.Storage;
        const operations: ReadonlyArray<
          Effect.Effect<
            URL | Blob | void,
            BlobNotFoundError,
            | StorageWriter.StorageWriter
            | StorageActionWriter.StorageActionWriter
          >
        > = [
          storage.getUrl(storageId),
          storage.get(storageId),
          storage.delete(storageId),
        ];
        for (const operation of operations) {
          const error = yield* Effect.flip(operation);
          Assert.instanceOf(error, BlobNotFoundError);
          Assert.strictEquals(error.id, storageId);
        }
      }).pipe(
        Effect.provide([
          Storage.layer(native),
          StorageWriter.layer(native),
          StorageActionWriter.layer(native),
        ]),
      );
    });

    yield* Test.test(
      "preserves unexpected read, upload, get, and store failures as defects",
    )(function* () {
      const failure = new Error("native failure");
      const reject = () => Promise.reject(failure);
      const native = makeNativeStorage({
        getUrl: reject,
        generateUploadUrl: reject,
        get: reject,
        store: reject,
      });

      yield* Effect.gen(function* () {
        const storage = yield* Storage.Storage;
        const operations: ReadonlyArray<
          Effect.Effect<
            unknown,
            BlobNotFoundError,
            | StorageWriter.StorageWriter
            | StorageActionWriter.StorageActionWriter
          >
        > = [
          storage.getUrl(storageId),
          storage.generateUploadUrl,
          storage.get(storageId),
          storage.store(new Blob()),
        ];
        for (const operation of operations) {
          const exitResult = yield* Effect.exit(operation);
          Assert.equals(exitResult, Exit.die(failure));
        }
      }).pipe(
        Effect.provide([
          Storage.layer(native),
          StorageWriter.layer(native),
          StorageActionWriter.layer(native),
        ]),
      );
    });

    yield* Test.test("treats malformed native URL strings as schema defects")(
      function* () {
        const native = makeNativeStorage({
          getUrl: () => Promise.resolve("not a URL"),
          generateUploadUrl: () => Promise.resolve("not a URL"),
        });

        yield* Effect.gen(function* () {
          const storage = yield* Storage.Storage;
          for (const operation of [
            storage.getUrl(storageId),
            storage.generateUploadUrl,
          ]) {
            const exit = yield* Effect.exit(operation);
            Assert.isExitFailure(exit);
            const [reason] = exit.cause.reasons;
            Assert.strictEquals(exit.cause.reasons.length, 1);
            Assert.defined(reason);
            Assert.hasTag(reason, "Die");
            Assert.instanceOf(reason.defect, Schema.SchemaError);
          }
        }).pipe(
          Effect.provide([Storage.layer(native), StorageWriter.layer(native)]),
        );
      },
    );
  });
});
