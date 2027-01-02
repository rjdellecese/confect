import { Test } from "effect/testing";
import * as QueryInitializer from "@confect/server/QueryInitializer";
import * as RuntimeMarker from "./RuntimeMarker";

export default Test.root("QueryInitializer")(function* () {
  yield* Test.test(
    "recognizes its errors by their runtime markers across module copies",
  )(function* () {
    const copy =
      yield* RuntimeMarker.reimport<typeof QueryInitializer>(
        "QueryInitializer",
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
  });
});
