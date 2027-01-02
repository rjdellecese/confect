import { Assert, Test } from "effect/testing";
import * as DocName from "@confect/cli/DocName";

export default Test.root("DocName")(function* () {
  yield* Test.suite("fromTableName")(function* () {
    for (const [tableName, expected] of [
      ["notes", "NotesDoc"],
      ["tags", "TagsDoc"],
      ["users", "UsersDoc"],
      ["userProfiles", "UserProfilesDoc"],
      ["user_profiles", "UserProfilesDoc"],
      ["my_table", "MyTableDoc"],
      ["table2", "Table2Doc"],
      ["table_2", "Table2Doc"],
    ] as const) {
      yield* Test.fn(`${tableName} -> ${expected}`)(() => {
        Assert.strictEquals<string>(DocName.fromTableName(tableName), expected);
      });
    }
  });
});
