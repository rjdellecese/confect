import { expectTypeOf } from "expect-type";
import { Test } from "effect/testing";
import type { UserIdentity as ConvexUserIdentity } from "convex/server";
import * as Schema from "effect/Schema";
import * as UserIdentity from "@confect/core/UserIdentity";
export default Test.root("UserIdentity")(function* () {
  yield* Test.fn("UserIdentity's encoded type extends Convex type")(() => {
    const _userIdentity = UserIdentity.UserIdentity({
      foo: Schema.String,
    });
    type EncodedUserIdentity = (typeof _userIdentity)["Encoded"];

    expectTypeOf<EncodedUserIdentity>().toExtend<ConvexUserIdentity>();
  });
});
