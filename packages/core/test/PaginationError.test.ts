import * as Effect from "effect/Effect";
import * as RuntimeMarker from "./RuntimeMarker";
import * as PaginationError from "@confect/core/PaginationError";
import { describe, expect, it } from "@effect/vitest";
import { ConvexError } from "convex/values";
import * as Option from "effect/Option";

describe("PaginationError", () => {
  it("recognizes Convex's structured invalid-cursor error", () => {
    const cause = new ConvexError({
      isConvexSystemError: true,
      paginationError: "InvalidCursor",
    });
    const error = Option.getOrThrow(
      PaginationError.fromConvexQueryError(cause),
    );

    expect(error).toBeInstanceOf(PaginationError.InvalidCursor);
    expect(error.cause).toBe(cause);
  });

  it("recognizes a stream cursor rejection after message redaction", () => {
    const data = { paginationError: "InvalidCursor" };
    const cause = new ConvexError(data);
    cause.message = "Server Error";
    expect(
      Option.getOrThrow(PaginationError.fromConvexQueryError(cause)).cause,
    ).toBe(cause);
    expect(
      Option.getOrThrow(PaginationError.fromConvexErrorData(data)).cause,
    ).toBe(data);
    expect(Option.isNone(PaginationError.fromConvexQueryError({ data }))).toBe(
      true,
    );
  });

  it("recognizes Convex's message-only fallback", () => {
    const cause = new Error("InvalidCursor: cursor has expired");
    const error = Option.getOrThrow(
      PaginationError.fromConvexQueryError(cause),
    );

    expect(error.cause).toBe(cause);
  });

  it("recognizes Convex's structured invalid-cursor error data", () => {
    const cause = {
      isConvexSystemError: true,
      paginationError: "InvalidCursor",
    } as const;
    const error = Option.getOrThrow(PaginationError.fromConvexErrorData(cause));

    expect(error.cause).toBe(cause);
  });

  it("rejects unrelated errors", () => {
    expect(
      Option.isNone(PaginationError.fromConvexQueryError(new Error("offline"))),
    ).toBe(true);
    expect(
      Option.isNone(
        PaginationError.fromConvexQueryError(
          new ConvexError({ _tag: "NotFound" }),
        ),
      ),
    ).toBe(true);
    expect(
      Option.isNone(PaginationError.fromConvexQueryError("InvalidCursor")),
    ).toBe(true);
    expect(
      Option.isNone(
        PaginationError.fromConvexErrorData({
          isConvexSystemError: true,
          paginationError: "InvalidPage",
        }),
      ),
    ).toBe(true);
    expect(
      Option.isNone(
        PaginationError.fromConvexErrorData(
          new Error("InvalidCursor: not server error data"),
        ),
      ),
    ).toBe(true);
  });
});

it.effect(
  "recognizes InvalidCursor by its runtime marker across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("@confect/core/PaginationError"),
      );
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
    }),
);
