import { Assert, Test } from "effect/testing";
import { LintResults, lintFixtures } from "./lintFixtures.ts";

const fixtures = [
  {
    name: "renames an aliased namespace import and its references",
    code: 'import * as Str from "effect/String";\nexport const upper = Str.toUpperCase("a");\n',
    output:
      'import * as String from "effect/String";\nexport const upper = String.toUpperCase("a");\n',
    reported: 1,
  },
  {
    name: "allows the module name with the global reached through globalThis",
    code: 'import * as String from "effect/String";\nexport const text = String.trim(globalThis.String(1));\n',
    reported: 0,
  },
  {
    name: "withholds the fix when the file reads the global",
    code: 'import * as Num from "effect/Number";\nexport const nan = Number.NaN;\nexport const one = Num.increment(0);\n',
    reported: 1,
  },
  {
    name: "allows a trailing underscore when the file declares the module name",
    code: 'import * as Order_ from "effect/Order";\nexport const Order = Order_.Number;\n',
    reported: 0,
  },
  {
    name: "removes a trailing underscore that no declaration needs",
    code: 'import * as Order_ from "effect/Order";\nexport const order = Order_.Number;\n',
    output:
      'import * as Order from "effect/Order";\nexport const order = Order.Number;\n',
    reported: 1,
  },
  {
    name: "adds a trailing underscore when the file declares the module name",
    code: 'import * as Ord from "effect/Order";\nexport const Order = Ord.Number;\n',
    output:
      'import * as Order_ from "effect/Order";\nexport const Order = Order_.Number;\n',
    reported: 1,
  },
  {
    name: "checks nested Effect subpaths",
    code: 'import type * as AiModel from "effect/ai/Model";\nexport type Model = AiModel.Model<"a", never, never>;\n',
    output:
      'import type * as Model_ from "effect/ai/Model";\nexport type Model = Model_.Model<"a", never, never>;\n',
    reported: 1,
  },
  {
    name: "checks @effect package subpaths",
    code: 'import * as Services from "@effect/platform-node/NodeServices";\nexport const services = Services.layer;\n',
    output:
      'import * as NodeServices from "@effect/platform-node/NodeServices";\nexport const services = NodeServices.layer;\n',
    reported: 1,
  },
  {
    name: "checks modules imported from a barrel",
    code: 'import { Record as Rec, pipe as p } from "effect";\nexport const keys = p({}, Rec.keys);\n',
    output:
      'import { Record, pipe as p } from "effect";\nexport const keys = p({}, Record.keys);\n',
    reported: 1,
  },
  {
    name: "keeps a type modifier on a barrel import",
    code: 'import { type Brand as B } from "effect";\nexport type Id = B.Branded<string, "Id">;\n',
    output:
      'import { type Brand } from "effect";\nexport type Id = Brand.Branded<string, "Id">;\n',
    reported: 1,
  },
  {
    name: "withholds the fix when a nested scope declares the name",
    code: 'import * as Str from "effect/String";\nexport const length = (String: string) => Str.length(String);\n',
    reported: 1,
  },
  {
    name: "withholds the fix when a reference is a shorthand property",
    code: 'import * as Str from "effect/String";\nexport const api = { Str };\n',
    reported: 1,
  },
  {
    name: "withholds the fix when a reference is exported by name",
    code: 'import * as Str from "effect/String";\nexport { Str };\n',
    reported: 1,
  },
  {
    name: "ignores the barrel namespace and its lowercase exports",
    code: 'import * as E from "effect";\nimport { pipe as p } from "effect";\nexport const value = p(1, E.Function.identity);\n',
    reported: 0,
  },
  {
    name: "ignores modules outside Effect",
    code: 'import * as NodePath from "node:path";\nimport * as Str from "string-utils/String";\nexport const join = [NodePath.join, Str];\n',
    reported: 0,
  },
];

export default Test.root("effectModuleImportName")(function* () {
  yield* Test.suite({
    label: "effect-module-import-name",
    shared: lintFixtures("effect-module-import-name", fixtures, [
      "lint",
      "fix",
    ]),
  })(function* () {
    for (const { name, code, output, reported } of fixtures) {
      yield* Test.test(name)(function* () {
        const results = yield* LintResults;
        const [before, fixed] = results[name];
        Assert.strictEquals(before.messages.length, reported);
        for (const message of before.messages) {
          Assert.includes(message, "the module's own name");
        }
        Assert.strictEquals(fixed.text, output ?? code);
        Assert.equals(
          fixed.messages,
          output === undefined ? before.messages : [],
        );
      });
    }
  });
});
