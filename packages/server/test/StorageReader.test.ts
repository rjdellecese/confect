import { Assert, Test } from "effect/testing";
import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import type { StorageReader as ConvexStorageReader } from "convex/server";
import { GenericId } from "@confect/core/GenericId";
import * as Effect from "effect/Effect";
import { BlobNotFoundError } from "@confect/server/BlobNotFoundError";
import * as StorageReader from "@confect/server/StorageReader";

const storageId = GenericId("_storage").make("storage-id");

const blobUrl =
  "https://happy-animal-123.convex.cloud/api/storage/11111111-2222-3333-4444-555555555555";

const fakeConvexStorageReader = (url: string | null) =>
  ({
    getUrl: () => Promise.resolve(url),
    getMetadata: () => Promise.resolve(null),
  }) satisfies ConvexStorageReader;

export default Test.root("StorageReader")(function* () {
  yield* Test.suite("StorageReader")(function* () {
    yield* Test.test("getUrl decodes the string Convex returns")(function* () {
      const services = yield* Layer.build(
        StorageReader.layer(fakeConvexStorageReader(blobUrl)),
      );
      const storageReader = Context.get(services, StorageReader.StorageReader);

      const url = yield* storageReader.getUrl(storageId);

      Assert.instanceOf(url, URL);
      Assert.strictEquals(url.href, blobUrl);
    });

    yield* Test.test(
      "getUrl fails with BlobNotFoundError when Convex returns null",
    )(function* () {
      const services = yield* Layer.build(
        StorageReader.layer(fakeConvexStorageReader(null)),
      );
      const storageReader = Context.get(services, StorageReader.StorageReader);

      const error = yield* Effect.flip(storageReader.getUrl(storageId));

      Assert.instanceOf(error, BlobNotFoundError);
      Assert.strictEquals(error.id, storageId);
    });
  });
});
