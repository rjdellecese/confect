import * as Effect from "effect/Effect";
import * as HashSet from "effect/HashSet";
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
  Stream.paginate(
    {
      cursor: initialCursor,
      seen:
        initialCursor === undefined
          ? HashSet.empty<string>()
          : HashSet.make(initialCursor),
    },
    ({ cursor, seen }) =>
      Effect.gen(function* () {
        const page = yield* fetchPage(cursor);
        const { pagination } = page;
        if (!pagination.hasMore) {
          return [items(page), Option.none()] as const;
        }
        if (HashSet.has(seen, pagination.nextCursor)) {
          return yield* InvalidPagination.make({ operation });
        }
        return [
          items(page),
          Option.some({
            cursor: pagination.nextCursor,
            seen: HashSet.add(seen, pagination.nextCursor),
          }),
        ] as const;
      }),
  );
