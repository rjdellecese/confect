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
  auditNode: {
    double: FunctionReference<
      "action",
      "public",
      { input: number },
      { decoded: number; raw: string }
    >;
  };
  clients: {
    echoAction: FunctionReference<
      "action",
      "public",
      { failure?: "typed" | "unknown"; value?: string },
      any
    >;
    echoMutation: FunctionReference<
      "mutation",
      "public",
      { failure?: "typed" | "unknown"; value?: string },
      any
    >;
    echoQuery: FunctionReference<
      "query",
      "public",
      { failure?: "typed" | "unknown"; value?: string },
      any
    >;
    read: FunctionReference<"query", "public", { caseId: string }, any>;
    write: FunctionReference<
      "mutation",
      "public",
      { caseId: string; value: string | null },
      any
    >;
  };
  groups: {
    authentication: {
      sign: FunctionReference<
        "mutation",
        "public",
        {
          aud: string | Array<string>;
          expiresInSeconds: number;
          extraClaims?: Record<
            string,
            | string
            | number
            | boolean
            | null
            | Array<string>
            | { count: number; enabled: boolean; optional: null }
          >;
        },
        string
      >;
      signInMiddleware: FunctionReference<"mutation", "public", {}, string>;
    };
    cacheControl: {
      control: FunctionReference<"query", "public", {}, any>;
      snapshot: FunctionReference<"query", "public", {}, any>;
    };
    cacheStubbed: {
      confectNoTime: FunctionReference<"query", "public", {}, number>;
      confectWithClock: FunctionReference<"query", "public", {}, number>;
      confectWithLog: FunctionReference<"query", "public", {}, number>;
      confectWithRawDateNow: FunctionReference<"query", "public", {}, number>;
      confectWithSnapshot: FunctionReference<"query", "public", {}, bigint>;
      confectWithSpan: FunctionReference<"query", "public", {}, number>;
    };
    contextReuse: {
      read: FunctionReference<
        "query",
        "public",
        { caseId: string; nonce: number },
        {
          functionType: string;
          previousInvocation: { nonce: number; subject: string | null } | null;
          subject: string | null;
          values: Array<string>;
        }
      >;
      write: FunctionReference<
        "mutation",
        "public",
        { caseId: string; nonce: number; value: string },
        {
          functionType: string;
          previousInvocation: { nonce: number; subject: string | null } | null;
          previousValues: Array<string>;
          subject: string | null;
          values: Array<string>;
        }
      >;
    };
    documentIds: {
      createAndDelete: FunctionReference<
        "mutation",
        "public",
        {},
        Id<"transactionNotes">
      >;
      inspect: FunctionReference<
        "query",
        "public",
        {
          input: string;
          table: "transactionNotes" | "_storage" | "_scheduled_functions";
        },
        {
          identified: { id: string; table: string } | null;
          parsed: string | null;
        }
      >;
      inspectFromMutation: FunctionReference<
        "mutation",
        "public",
        {
          input: string;
          table: "transactionNotes" | "_storage" | "_scheduled_functions";
        },
        {
          identified: { id: string; table: string } | null;
          parsed: string | null;
        }
      >;
      nativeSampleId: FunctionReference<
        "query",
        "public",
        {
          input: string;
          table: "transactionNotes" | "_storage" | "_scheduled_functions";
        },
        string | null
      >;
    };
    environment: {
      read: FunctionReference<
        "query",
        "public",
        { name: string },
        string | null
      >;
    };
    httpVectors: {
      seed: FunctionReference<
        "mutation",
        "public",
        { caseId: string },
        Array<Id<"httpVectors">>
      >;
    };
    metadata: {
      actionMetadata: FunctionReference<
        "action",
        "public",
        {},
        {
          deploymentName: string;
          functionName: string;
          functionType: string;
          ip: string | null;
          requestId: string;
          scheduledFunctionId: string | null;
        }
      >;
      mutationMetadata: FunctionReference<
        "mutation",
        "public",
        {},
        {
          deploymentName: string;
          functionName: string;
          functionType: string;
          ip: string | null;
          nestedMutationAfterWriteTs: bigint;
          nestedMutationTs: bigint;
          nestedQueryTs: bigint;
          remainingWrites: number;
          repeatedSnapshotTs: bigint;
          requestId: string;
          scheduledFunctionId: string | null;
          snapshotTs: bigint;
          staleQueryTs: bigint;
        }
      >;
      queryMetadata: FunctionReference<
        "query",
        "public",
        {},
        {
          deploymentName: string;
          functionName: string;
          functionType: string;
          remainingReads: number;
          repeatedSnapshotTs: bigint;
          snapshotTs: bigint;
        }
      >;
    };
    mounts: {
      attempt: FunctionReference<
        "mutation",
        "public",
        { amount: number; caseId: string },
        { tag: string; value: number }
      >;
      blob: FunctionReference<
        "action",
        "public",
        { text: string },
        { path: string; text: string }
      >;
      lookup: FunctionReference<"query", "public", { id: string }, string>;
      page: FunctionReference<
        "query",
        "public",
        {
          caseId: string;
          paginationOpts: {
            cursor: string | null;
            endCursor?: string | null;
            id?: number;
            maximumBytesRead?: number;
            maximumRowsRead?: number;
            numItems: number;
          };
          twice: boolean;
        },
        {
          continueCursor: string;
          isDone: boolean;
          page: Array<number>;
          pageStatus?: "SplitRecommended" | "SplitRequired" | null;
          splitCursor?: string | null;
        }
      >;
      schedule: FunctionReference<
        "mutation",
        "public",
        { caseId: string },
        null
      >;
      seed: FunctionReference<"mutation", "public", { caseId: string }, number>;
      snapshot: FunctionReference<
        "query",
        "public",
        { caseId: string },
        {
          audit: Array<number>;
          left: {
            entries: Array<number>;
            history: Array<number>;
            path: string;
          };
          raw: Array<string>;
          right: {
            entries: Array<number>;
            history: Array<number>;
            path: string;
          };
        }
      >;
    };
    pagination: {
      insert: FunctionReference<
        "mutation",
        "public",
        { caseId: string; ranks: Array<number> },
        null
      >;
      list: FunctionReference<
        "query",
        "public",
        {
          caseId: string;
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
          page: Array<number>;
          pageStatus?: "SplitRecommended" | "SplitRequired" | null;
          splitCursor?: string | null;
        }
      >;
      remove: FunctionReference<
        "mutation",
        "public",
        { caseId: string; ranks: Array<number> },
        null
      >;
      seed: FunctionReference<
        "mutation",
        "public",
        { caseId: string; ranks: Array<number> },
        null
      >;
    };
    queryStream: {
      paginateByConstructor: FunctionReference<
        "query",
        "public",
        {
          caseId: string;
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
            _id: Id<"queryStreamNotes">;
            caseId: string;
            constructor?: number;
            label: string;
          }>;
          pageStatus?: "SplitRecommended" | "SplitRequired" | null;
          splitCursor?: string | null;
        }
      >;
      seed: FunctionReference<
        "mutation",
        "public",
        {
          caseId: string;
          notes: Array<{ constructor?: number; label: string }>;
        },
        null
      >;
    };
    rootDependencies: {
      ask: FunctionReference<"query", "public", { name: string }, string>;
      greet: FunctionReference<"query", "public", { name: string }, string>;
      greetAgain: FunctionReference<
        "mutation",
        "public",
        { name: string },
        string
      >;
    };
    scheduling: {
      manyOpsMutation: FunctionReference<"mutation", "public", {}, number>;
      manyOpsQuery: FunctionReference<"query", "public", {}, number>;
    };
    storage: {
      deleteAndGet: FunctionReference<
        "mutation",
        "public",
        { storageId: Id<"_storage"> },
        { id: string; tag: "BlobNotFoundError" }
      >;
      deleteBlob: FunctionReference<
        "mutation",
        "public",
        { storageId: Id<"_storage"> },
        null
      >;
      generateUploadUrl: FunctionReference<"mutation", "public", {}, string>;
      get: FunctionReference<
        "action",
        "public",
        { storageId: Id<"_storage"> },
        string
      >;
      getMutation: FunctionReference<
        "mutation",
        "public",
        { storageId: Id<"_storage"> },
        { size: number; storageId: Id<"_storage">; text: string; type: string }
      >;
      getUrl: FunctionReference<
        "query",
        "public",
        { storageId: Id<"_storage"> },
        string
      >;
      limitedFiles: FunctionReference<
        "mutation",
        "public",
        {
          limits: {
            fileReadBytes: number;
            fileWriteBytes: number;
            filesRead: number;
            filesWritten: number;
          };
          sizes: Array<number>;
          storageIds: Array<Id<"_storage">>;
        },
        {
          failures: Array<string>;
          metrics: {
            fileReadBytes: number;
            fileWriteBytes: number;
            filesRead: number;
            filesWritten: number;
          };
          storageIds: Array<Id<"_storage">>;
        }
      >;
      rollback: FunctionReference<
        "mutation",
        "public",
        { readId: Id<"_storage"> },
        {
          metrics: {
            fileReadBytes: number;
            fileWriteBytes: number;
            filesRead: number;
            filesWritten: number;
          };
          parentId: Id<"_storage">;
          rolledBackId: Id<"_storage">;
        }
      >;
      staleRead: FunctionReference<
        "mutation",
        "public",
        { stale: boolean },
        { storageId: Id<"_storage">; text: string; url: string | null }
      >;
      store: FunctionReference<
        "action",
        "public",
        { text: string },
        Id<"_storage">
      >;
      storeMutation: FunctionReference<
        "mutation",
        "public",
        { sha256?: string; text: string; type: string },
        { size: number; storageId: Id<"_storage">; text: string; type: string }
      >;
    };
    transactions: {
      commits: FunctionReference<
        "query",
        "public",
        { caseId: string },
        Array<{
          committedAt: bigint | import("convex/values").CommitTsPlaceholder;
          label: string;
        }>
      >;
      limitedRead: FunctionReference<
        "query",
        "public",
        { caseId: string; limit: number },
        Array<string>
      >;
      limitedReadFromMutation: FunctionReference<
        "mutation",
        "public",
        { caseId: string; limit: number },
        Array<string>
      >;
      limitedWrite: FunctionReference<
        "mutation",
        "public",
        { caseId: string; limit: number },
        null
      >;
      recordCommit: FunctionReference<
        "mutation",
        "public",
        { caseId: string; label: string },
        {
          committedAt: bigint | import("convex/values").CommitTsPlaceholder;
          nested: bigint | import("convex/values").CommitTsPlaceholder;
          pendingWhileRunning: boolean;
        }
      >;
      rollback: FunctionReference<
        "mutation",
        "public",
        { caseId: string },
        boolean
      >;
      seed: FunctionReference<
        "mutation",
        "public",
        { caseId: string; count: number },
        null
      >;
      staleRead: FunctionReference<
        "mutation",
        "public",
        { caseId: string; stale: boolean },
        Array<string>
      >;
    };
  };
  metadataNode: {
    metadata: FunctionReference<
      "action",
      "public",
      {},
      {
        deploymentName: string;
        functionName: string;
        functionType: string;
        ip: string | null;
        requestId: string;
        scheduledFunctionId: string | null;
      }
    >;
  };
  rootDependenciesNode: {
    greet: FunctionReference<"action", "public", { name: string }, string>;
    greetFromPlatform: FunctionReference<
      "action",
      "public",
      { name: string },
      string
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
    metadata: {
      snapshotMutation: FunctionReference<
        "mutation",
        "internal",
        {},
        { after: bigint; before: bigint }
      >;
    };
    storage: {
      exerciseFiles: FunctionReference<
        "mutation",
        "internal",
        { sizes: Array<number>; storageIds: Array<Id<"_storage">> },
        {
          failures: Array<string>;
          metrics: {
            fileReadBytes: number;
            fileWriteBytes: number;
            filesRead: number;
            filesWritten: number;
          };
          storageIds: Array<Id<"_storage">>;
        }
      >;
      pendingUrl: FunctionReference<
        "query",
        "internal",
        { storageId: Id<"_storage"> },
        string | null
      >;
      replaceThenFail: FunctionReference<
        "mutation",
        "internal",
        { parentId: Id<"_storage">; readId: Id<"_storage"> },
        Id<"_storage">
      >;
    };
    transactions: {
      read: FunctionReference<
        "query",
        "internal",
        { caseId: string },
        Array<string>
      >;
      stamp: FunctionReference<
        "mutation",
        "internal",
        {
          at: bigint | import("convex/values").CommitTsPlaceholder;
          caseId: string;
          label: string;
        },
        bigint | import("convex/values").CommitTsPlaceholder
      >;
      write: FunctionReference<
        "mutation",
        "internal",
        { caseId: string; fail: boolean; value: string },
        null
      >;
    };
  };
};

export declare const components: {
  left: import("../../component/convex/_generated/component.js").ComponentApi<"left">;
  right: import("../../component/convex/_generated/component.js").ComponentApi<"right">;
  audit: import("../../audit/_generated/component.js").ComponentApi<"audit">;
};
