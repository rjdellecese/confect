import { Assert, Test } from "effect/testing";
import * as Record from "effect/Record";
import * as Array from "effect/Array";
import { CodeBlockWriter } from "@confect/cli/CodeBlockWriter";
import * as FunctionModule from "@confect/cli/FunctionModule";
import * as templates from "@confect/cli/templates";
import { expectTypeOf } from "expect-type";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as MutableRef from "effect/MutableRef";
import * as Option from "effect/Option";
import * as Tracer from "effect/Tracer";

class Line extends Context.Service<Line, string>()(
  "@confect/cli/test/EffectHelpers.test/Line",
) {}

export default Test.root("EffectHelpers")(function* () {
  yield* Test.test(
    "captures template arguments at the call and allocates writers per run",
  )(function* () {
    const reads = MutableRef.make(0);
    const options = {
      functionNames: ["first"],
      registeredFunctionsImportPath: "./original",
      get useNode() {
        MutableRef.increment(reads);
        return false;
      },
    };
    const render = FunctionModule.render(options);
    Assert.strictEquals(MutableRef.get(reads), 1);
    options.functionNames = ["replacement"];
    options.registeredFunctionsImportPath = "./replacement";

    const first = yield* render;
    const second = yield* render;
    Assert.strictEquals(first, second);
    Assert.includes(first, 'from "./original"');
    Assert.includes(first, "export const first");
    Assert.notIncludes(first, "replacement");
    Assert.notIncludes(first, '"use node"');
    Assert.strictEquals(MutableRef.get(reads), 1);
    const defaultOptions: Parameters<typeof FunctionModule.render>[0] = {
      functionNames: ["defaulted"],
      registeredFunctionsImportPath: "./defaulted",
    };
    const defaultRender = FunctionModule.render(defaultOptions);
    defaultOptions.useNode = true;
    const actual = yield* defaultRender;
    Assert.notIncludes(actual, '"use node"');
    const rendered = yield* FunctionModule.render({
      functionNames: ["next"],
      registeredFunctionsImportPath: "./next",
      useNode: true,
    });
    Assert.includes(rendered, '"use node"');
  });

  yield* Test.test(
    "renders nested assembly repeatedly without accumulating writer state",
  )(function* () {
    const render = templates.assembledSpec({
      nodes: [
        {
          segment: "parent",
          importBinding: Option.none(),
          children: [
            {
              segment: "child",
              importBinding: Option.none(),
              children: [],
            },
          ],
        },
      ],
    });
    const first = yield* render;
    const actual2 = yield* render;
    Assert.strictEquals(actual2, first);
    Assert.includes(first, '["child"]: GroupSpec_.make(),');
  });

  yield* Test.test(
    "preserves the indent prototype method, receiver, and generic channels",
  )(function* () {
    const first = new CodeBlockWriter({ indentNumberOfSpaces: 2 });
    const second = new CodeBlockWriter({ indentNumberOfSpaces: 4 });
    const receiver = CodeBlockWriter.prototype.indent.bind(second);
    const runs = MutableRef.make(0);
    const line = Effect.andThen(Line, (text) => {
      MutableRef.increment(runs);
      return text === "fail"
        ? Effect.fail("failure" as const)
        : second.writeLine(text);
    });
    const indented = second.indent(line);
    expectTypeOf(indented).toEqualTypeOf<
      Effect.Effect<void, "failure", Line>
    >();
    Assert.strictEquals(Record.has(second, "indent"), false);
    Assert.strictEquals(MutableRef.get(runs), 0);
    const contents = yield* second.toString();
    Assert.strictEquals(contents, "");

    yield* indented.pipe(Effect.provideService(Line, "line"));
    yield* indented.pipe(Effect.provideService(Line, "again"));
    yield* receiver(second.writeLine("bound"));
    yield* second.writeLine("outside");
    const contents2 = yield* first.toString();
    Assert.strictEquals(contents2, "");
    const contents3 = yield* second.toString();
    Assert.strictEquals(contents3, "    line\n    again\n    bound\noutside\n");
    Assert.strictEquals(MutableRef.get(runs), 2);

    const failed = yield* indented.pipe(
      Effect.provideService(Line, "fail"),
      Effect.result,
    );
    Assert.ok(failed._tag === "Failure");
    Assert.strictEquals(failed.failure, "failure");
  });

  yield* Test.test("keeps internal helpers within their caller's span")(
    function* () {
      const spans: Array<Tracer.Span> = [];
      const tracer = Tracer.make({
        span(options) {
          const span = new Tracer.NativeSpan(options);
          spans.push(span);
          return span;
        },
      });
      const writer = new CodeBlockWriter();
      const parentName = yield* writer
        .indent(
          Effect.gen(function* () {
            Assert.strictEquals((yield* Effect.currentSpan).name, "caller");
            yield* templates.services({ schemaImportPath: "./schema" });
          }),
        )
        .pipe(
          Effect.andThen(Effect.map(Effect.currentSpan, (span) => span.name)),
          Effect.withSpan("caller"),
          Effect.provideService(Tracer.Tracer, tracer),
        );
      Assert.strictEquals(parentName, "caller");
      Assert.equals(
        Array.map(spans, (span) => span.name),
        ["caller"],
      );
    },
  );
});
