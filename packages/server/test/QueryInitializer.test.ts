import * as QueryInitializer from "@confect/server/QueryInitializer";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as RuntimeMarker from "./RuntimeMarker";

it.effect(
  "recognizes its errors by their runtime markers across module copies",
  () =>
    Effect.gen(function* () {
      const copy = yield* RuntimeMarker.reimport(
        () => import("@confect/server/QueryInitializer"),
      );
      yield* RuntimeMarker.verify({
        original: QueryInitializer.GetByIdFailure,
        copy: copy.GetByIdFailure,
        typeId: "~@confect/server/QueryInitializer/GetByIdFailure",
        fields: { id: "note-id", tableName: "notes" },
        wire: { _tag: "GetByIdFailure", id: "note-id", tableName: "notes" },
      });
      yield* RuntimeMarker.verify({
        original: QueryInitializer.GetByIndexFailure,
        copy: copy.GetByIndexFailure,
        typeId: "~@confect/server/QueryInitializer/GetByIndexFailure",
        fields: {
          tableName: "notes",
          indexName: "by_text",
          indexFieldValues: ["hello"],
        },
        wire: {
          _tag: "GetByIndexFailure",
          tableName: "notes",
          indexName: "by_text",
          indexFieldValues: ["hello"],
        },
      });
    }),
);
