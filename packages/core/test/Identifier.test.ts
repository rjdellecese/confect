import * as assert from "node:assert/strict";
import { Assert, Test } from "effect/testing";

import * as Identifier from "@confect/core/Identifier";
export default Test.root("Identifier")(function* () {
  yield* Test.suite("validateConfectFunctionIdentifier")(function* () {
    for (const [identifier] of [
      ["notes"],
      ["notes_v2"],
      ["notesV2"],
      ["_internal"],
      ["$secret"],
      ["NotesV2"],
    ]) {
      yield* Test.fn(`accepts ${identifier}`)(() => {
        Assert.doesNotThrow(() =>
          Identifier.validateConfectFunctionIdentifier(identifier),
        );
      });
    }

    for (const [identifier] of [
      ["123notes"],
      ["user-profiles"],
      ["with-dash"],
      [""],
    ]) {
      yield* Test.fn(
        `rejects ${identifier} as not matching the JS identifier pattern`,
      )(() => {
        assert.throws(
          () => Identifier.validateConfectFunctionIdentifier(identifier),
          new Error(
            `Expected a valid Confect function identifier, but received: "${identifier}". Valid identifiers must start with a letter, underscore, or dollar sign, and can only contain letters, numbers, underscores, or dollar signs.`,
          ),
        );
      });
    }

    for (const [identifier] of [["import"], ["class"], ["return"], ["await"]]) {
      yield* Test.fn(`rejects ${identifier} as a reserved JS identifier`)(
        () => {
          assert.throws(
            () => Identifier.validateConfectFunctionIdentifier(identifier),
            new Error(
              `Expected a valid Confect function identifier, but received: "${identifier}". "${identifier}" is a reserved JavaScript identifier.`,
            ),
          );
        },
      );
    }

    for (const [identifier] of [["schema"], ["http"], ["crons"]]) {
      yield* Test.fn(`rejects ${identifier} as a reserved Convex file name`)(
        () => {
          assert.throws(
            () => Identifier.validateConfectFunctionIdentifier(identifier),
            new Error(
              `Expected a valid Confect function identifier, but received: "${identifier}". "${identifier}" is a reserved Convex file name.`,
            ),
          );
        },
      );
    }
  });

  yield* Test.suite("validateConfectTableIdentifier")(function* () {
    for (const [identifier] of [
      ["notes"],
      ["notes_v2"],
      ["notesV2"],
      ["users"],
      ["AccountBalances"],
    ]) {
      yield* Test.fn(`accepts ${identifier}`)(() => {
        Assert.doesNotThrow(() =>
          Identifier.validateConfectTableIdentifier(identifier),
        );
      });
    }

    for (const [identifier] of [
      ["_internal"],
      ["_scheduled_functions"],
      ["123notes"],
      ["user-profiles"],
      ["$secret"],
      [""],
    ]) {
      yield* Test.fn(
        `rejects ${identifier} as not matching the table identifier pattern`,
      )(() => {
        assert.throws(
          () => Identifier.validateConfectTableIdentifier(identifier),
          /Valid table identifiers/,
        );
      });
    }

    for (const [identifier] of [["import"], ["class"], ["return"], ["await"]]) {
      yield* Test.fn(`rejects ${identifier} as a reserved JS identifier`)(
        () => {
          assert.throws(
            () => Identifier.validateConfectTableIdentifier(identifier),
            /reserved JavaScript identifier/,
          );
        },
      );
    }

    yield* Test.fn(
      "does NOT reject reserved Convex file names (those are orthogonal to table naming)",
    )(() => {
      Assert.doesNotThrow(() =>
        Identifier.validateConfectTableIdentifier("schema"),
      );
      Assert.doesNotThrow(() =>
        Identifier.validateConfectTableIdentifier("http"),
      );
      Assert.doesNotThrow(() =>
        Identifier.validateConfectTableIdentifier("crons"),
      );
    });
  });
});
