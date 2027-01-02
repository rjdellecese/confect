import { Assert, Test } from "effect/testing";
import * as RuntimeMarker from "./RuntimeMarker";
import * as PaginationError from "@confect/core/PaginationError";
import { ConvexError } from "convex/values";
import * as Option from "effect/Option";
export default Test.root("PaginationError")(function* () {
  yield* Test.suite("PaginationError")(function* () {
    yield* Test.fn("recognizes Convex's structured invalid-cursor error")(
      () => {
        const cause = new ConvexError({
          isConvexSystemError: true,
          paginationError: "InvalidCursor",
        });
        const error = Option.getOrThrow(
          PaginationError.fromConvexQueryError(cause),
        );

        Assert.instanceOf(error, PaginationError.InvalidCursor);
        Assert.strictEquals(error.cause, cause);
      },
    );

    yield* Test.fn(
      "recognizes a stream cursor rejection after message redaction",
    )(() => {
      const data = { paginationError: "InvalidCursor" };
      const cause = new ConvexError(data);
      cause.message = "Server Error";
      Assert.strictEquals(
        Option.getOrThrow(PaginationError.fromConvexQueryError(cause)).cause,
        cause,
      );
      Assert.strictEquals(
        Option.getOrThrow(PaginationError.fromConvexErrorData(data)).cause,
        data,
      );
      Assert.strictEquals(
        Option.isNone(PaginationError.fromConvexQueryError({ data })),
        true,
      );
    });

    yield* Test.fn("recognizes Convex's message-only fallback")(() => {
      const cause = new Error("InvalidCursor: cursor has expired");
      const error = Option.getOrThrow(
        PaginationError.fromConvexQueryError(cause),
      );

      Assert.strictEquals(error.cause, cause);
    });

    yield* Test.fn("recognizes Convex's structured invalid-cursor error data")(
      () => {
        const cause = {
          isConvexSystemError: true,
          paginationError: "InvalidCursor",
        } as const;
        const error = Option.getOrThrow(
          PaginationError.fromConvexErrorData(cause),
        );

        Assert.strictEquals(error.cause, cause);
      },
    );

    yield* Test.fn("rejects unrelated errors")(() => {
      Assert.strictEquals(
        Option.isNone(
          PaginationError.fromConvexQueryError(new Error("offline")),
        ),
        true,
      );
      Assert.strictEquals(
        Option.isNone(
          PaginationError.fromConvexQueryError(
            new ConvexError({ _tag: "NotFound" }),
          ),
        ),
        true,
      );
      Assert.strictEquals(
        Option.isNone(PaginationError.fromConvexQueryError("InvalidCursor")),
        true,
      );
      Assert.strictEquals(
        Option.isNone(
          PaginationError.fromConvexErrorData({
            isConvexSystemError: true,
            paginationError: "InvalidPage",
          }),
        ),
        true,
      );
      Assert.strictEquals(
        Option.isNone(
          PaginationError.fromConvexErrorData(
            new Error("InvalidCursor: not server error data"),
          ),
        ),
        true,
      );
    });
  });

  yield* Test.test(
    "recognizes InvalidCursor by its runtime marker across module copies",
  )(function* () {
    const copy =
      yield* RuntimeMarker.reimport<typeof PaginationError>("PaginationError");
    yield* RuntimeMarker.verify({
      original: PaginationError.InvalidCursor,
      copy: copy.InvalidCursor,
      typeId: "~@confect/core/PaginationError/InvalidCursor",
      fields: { cause: new Error("InvalidCursor") },
      wire: {
        _tag: "InvalidCursor",
        cause: { name: "Error", message: "InvalidCursor" },
      },
    });
  });
});
