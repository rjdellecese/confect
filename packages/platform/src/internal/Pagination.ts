import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { InvalidPagination } from "../PlatformError.js";

/**
 * @internal
 */
export const stream = <
  Page extends {
    readonly pagination:
      | { readonly hasMore: true; readonly nextCursor: string }
      | { readonly hasMore: false };
  },
  A,
  E,
>(
  operation: string,
  initialCursor: string | undefined,
  fetchPage: (cursor: string | undefined) => Effect.Effect<Page, E>,
  items: (page: Page) => ReadonlyArray<A>,
): Stream.Stream<A, E | InvalidPagination> =>
  Stream.suspend(() => {
    const seen = new Set(initialCursor === undefined ? [] : [initialCursor]);
    return Stream.paginate(initialCursor, (cursor) =>
      Effect.gen(function* () {
        const page = yield* fetchPage(cursor);
        const { pagination } = page;
        if (!pagination.hasMore) {
          return [items(page), Option.none()] as const;
        }
        if (seen.has(pagination.nextCursor)) {
          return yield* InvalidPagination.make({ operation });
        }
        seen.add(pagination.nextCursor);
        return [items(page), Option.some(pagination.nextCursor)] as const;
      }),
    );
  });
