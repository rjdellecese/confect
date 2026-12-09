/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type { FunctionReference } from "convex/server";
import type { GenericId as Id } from "convex/values";

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: {
  databaseReader: {
    getNote: FunctionReference<
      "query",
      "public",
      { noteId: Id<"notes"> },
      {
        _creationTime: number;
        _id: Id<"notes">;
        author?: { name: string; role: "admin" | "user" };
        embedding?: Array<number>;
        tag?: string;
        text: string;
        userId?: Id<"users">;
      }
    >;
    listNotes: FunctionReference<
      "query",
      "public",
      {},
      Array<{
        _creationTime: number;
        _id: Id<"notes">;
        author?: { name: string; role: "admin" | "user" };
        embedding?: Array<number>;
        tag?: string;
        text: string;
        userId?: Id<"users">;
      }>
    >;
    paginateNotes: FunctionReference<
      "query",
      "public",
      {
        paginationOpts: {
          cursor: string | null;
          endCursor?: string | null;
          id?: number;
          maximumBytesRead?: number;
          maximumRowsRead?: number;
          numItems: number;
        };
      },
      {
        continueCursor: string;
        isDone: boolean;
        page: Array<{
          _creationTime: number;
          _id: Id<"notes">;
          author?: { name: string; role: "admin" | "user" };
          embedding?: Array<number>;
          tag?: string;
          text: string;
          userId?: Id<"users">;
        }>;
        pageStatus?: "SplitRecommended" | "SplitRequired" | null;
        splitCursor?: string | null;
      }
    >;
    paginateNotesOrFail: FunctionReference<
      "query",
      "public",
      {
        paginationOpts: {
          cursor: string | null;
          endCursor?: string | null;
          id?: number;
          maximumBytesRead?: number;
          maximumRowsRead?: number;
          numItems: number;
        };
        shouldFail: boolean;
      },
      {
        continueCursor: string;
        isDone: boolean;
        page: Array<{
          _creationTime: number;
          _id: Id<"notes">;
          author?: { name: string; role: "admin" | "user" };
          embedding?: Array<number>;
          tag?: string;
          text: string;
          userId?: Id<"users">;
        }>;
        pageStatus?: "SplitRecommended" | "SplitRequired" | null;
        splitCursor?: string | null;
      }
    >;
    paginateNotesWithFilter: FunctionReference<
      "query",
      "public",
      {
        paginationOpts: {
          cursor: string | null;
          endCursor?: string | null;
          id?: number;
          maximumBytesRead?: number;
          maximumRowsRead?: number;
          numItems: number;
        };
        tag: string;
      },
      {
        continueCursor: string;
        isDone: boolean;
        page: Array<{
          _creationTime: number;
          _id: Id<"notes">;
          author?: { name: string; role: "admin" | "user" };
          embedding?: Array<number>;
          tag?: string;
          text: string;
          userId?: Id<"users">;
        }>;
        pageStatus?: "SplitRecommended" | "SplitRequired" | null;
        splitCursor?: string | null;
      }
    >;
  };
  groups: {
    aliasImporter: {
      echo: FunctionReference<"query", "public", {}, string>;
    };
    cjsImporter: {
      now: FunctionReference<"query", "public", {}, string>;
    };
    commitTimestamps: {
      list: FunctionReference<
        "query",
        "public",
        {},
        Array<{
          _creationTime: number;
          _id: Id<"commitLog">;
          committedAt: bigint | import("convex/values").CommitTsPlaceholder;
          label: string;
        }>
      >;
      record: FunctionReference<
        "mutation",
        "public",
        { label: string },
        {
          committedAt: bigint | import("convex/values").CommitTsPlaceholder;
          id: Id<"commitLog">;
          nested: bigint | import("convex/values").CommitTsPlaceholder;
          pendingWhileRunning: boolean;
        }
      >;
    };
    middleware: {
      firstNoteForViewer: FunctionReference<"query", "public", {}, string>;
      shoutName: FunctionReference<"query", "public", {}, string>;
      viewerName: FunctionReference<"query", "public", {}, string>;
      viewerNameAction: FunctionReference<"action", "public", {}, string>;
      viewerNameMutation: FunctionReference<"mutation", "public", {}, string>;
    };
    middlewareOptions: {
      action: FunctionReference<"action", "public", {}, string>;
      longName: FunctionReference<"query", "public", {}, string>;
      mutation: FunctionReference<"mutation", "public", {}, string>;
      shortName: FunctionReference<"query", "public", {}, string>;
    };
    middlewareOrder: {
      record: FunctionReference<
        "mutation",
        "public",
        { blocked: boolean; blockedAtFunction: boolean },
        null
      >;
      recordPlain: FunctionReference<"mutation", "public", {}, null>;
    };
    notes: {
      delete_: FunctionReference<
        "mutation",
        "public",
        { noteId: Id<"notes"> },
        null
      >;
      getFirst: FunctionReference<
        "query",
        "public",
        {},
        {
          _creationTime: number;
          _id: Id<"notes">;
          author?: { name: string; role: "admin" | "user" };
          embedding?: Array<number>;
          tag?: string;
          text: string;
          userId?: Id<"users">;
        } | null
      >;
      insert: FunctionReference<
        "mutation",
        "public",
        { text: string },
        Id<"notes">
      >;
      list: FunctionReference<
        "query",
        "public",
        {},
        Array<{
          _creationTime: number;
          _id: Id<"notes">;
          author?: { name: string; role: "admin" | "user" };
          embedding?: Array<number>;
          tag?: string;
          text: string;
          userId?: Id<"users">;
        }>
      >;
    };
    random: {
      getNumber: FunctionReference<"action", "public", {}, number>;
      stats: {
        count: FunctionReference<"query", "public", {}, number>;
      };
    };
    runners: {
      countNotesViaRunner: FunctionReference<"action", "public", {}, number>;
      getNumberViaRunner: FunctionReference<"action", "public", {}, number>;
      insertNoteViaRunner: FunctionReference<
        "action",
        "public",
        { text: string },
        Id<"notes">
      >;
    };
    scheduling: {
      manyOpsMutation: FunctionReference<"mutation", "public", {}, number>;
      manyOpsQuery: FunctionReference<"query", "public", {}, number>;
    };
    typedErrors: {
      deleteNoteOrFail: FunctionReference<
        "mutation",
        "public",
        { asAdmin: boolean; noteId: Id<"notes"> },
        null
      >;
      failingAction: FunctionReference<
        "action",
        "public",
        { kind: "notFound" | "forbidden" },
        null
      >;
      getNoteOrFail: FunctionReference<
        "query",
        "public",
        { noteId: Id<"notes"> },
        {
          _creationTime: number;
          _id: Id<"notes">;
          author?: { name: string; role: "admin" | "user" };
          embedding?: Array<number>;
          tag?: string;
          text: string;
          userId?: Id<"users">;
        }
      >;
      insertThenFail: FunctionReference<
        "mutation",
        "public",
        { text: string },
        null
      >;
      tryDeleteNote: FunctionReference<
        "action",
        "public",
        { asAdmin: boolean; noteId: Id<"notes"> },
        | { _tag: "Ok" }
        | { _tag: "NotFound"; id: string }
        | { _tag: "Forbidden"; reason: string }
      >;
      tryFailingAction: FunctionReference<
        "action",
        "public",
        { kind: "notFound" | "forbidden" },
        { _tag: "NotFound"; id: string } | { _tag: "Forbidden"; reason: string }
      >;
      tryGetNote: FunctionReference<
        "query",
        "public",
        { noteId: Id<"notes"> },
        { _tag: "Ok"; text: string } | { _tag: "NotFound"; id: string }
      >;
      tryInternalGetNote: FunctionReference<
        "action",
        "public",
        { noteId: Id<"notes"> },
        { _tag: "Ok"; text: string } | { _tag: "NotFound"; id: string }
      >;
    };
  };
  typedErrorsNode: {
    failingNodeAction: FunctionReference<
      "action",
      "public",
      { id: string },
      null
    >;
  };
};

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: {
  groups: {
    commitTimestamps: {
      stamp: FunctionReference<
        "mutation",
        "internal",
        {
          at: bigint | import("convex/values").CommitTsPlaceholder;
          label: string;
        },
        bigint | import("convex/values").CommitTsPlaceholder
      >;
    };
    middlewareHelpers: {
      firstUsername: FunctionReference<"query", "internal", {}, string | null>;
    };
    notes: {
      internalGetFirst: FunctionReference<
        "query",
        "internal",
        {},
        {
          _creationTime: number;
          _id: Id<"notes">;
          author?: { name: string; role: "admin" | "user" };
          embedding?: Array<number>;
          tag?: string;
          text: string;
          userId?: Id<"users">;
        } | null
      >;
    };
    typedErrors: {
      internalGetNoteOrFail: FunctionReference<
        "query",
        "internal",
        { noteId: Id<"notes"> },
        {
          _creationTime: number;
          _id: Id<"notes">;
          author?: { name: string; role: "admin" | "user" };
          embedding?: Array<number>;
          tag?: string;
          text: string;
          userId?: Id<"users">;
        }
      >;
    };
  };
};

export declare const components: {};
