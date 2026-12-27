import * as NodeAssert from "node:assert/strict";
import * as Functions from "@distilled.cloud/convex/functions";
import * as Push from "@distilled.cloud/convex/unstable/functions";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as DeploymentChecks from "./DeploymentChecks.ts";
import * as DisposableBackend from "./DisposableBackend.ts";

export const auth = `export default {
  providers: [{ domain: "https://issuer.invalid", applicationID: "example" }]
};`;

export const nativeModule = `import { query, mutation } from "./_generated/server";
import { v } from "convex/values";
export const subject = query({
  handler: async ctx => (await ctx.auth.getUserIdentity())?.subject ?? null,
});
export const findNote = query({
  handler: ctx => ctx.db.query("notes").withIndex("by_text", q => q.eq("text", "match")).unique(),
});
export const invalidNote = mutation({ handler: ctx => ctx.db.insert("notes", { text: 1 }) });
export const invalidReturn = query({ returns: v.string(), handler: () => 42 });
export const fail = query({
  handler: () => {
    throw new TypeError("mapped failure");
  },
});`;

const query = Effect.fn("ExampleContract.query")(function* (
  path: string,
  authorization: string,
) {
  const response = yield* HttpClient.post(
    `${DisposableBackend.url}/api/query`,
    {
      headers: { Authorization: `Convex ${authorization}` },
      body: HttpBody.jsonUnsafe({
        path,
        args: {},
        format: "convex_encoded_json",
      }),
    },
  );
  const { value } = yield* HttpClientResponse.schemaBodyJson(
    Schema.Struct({ status: Schema.Literal("success"), value: Schema.Unknown }),
  )(response);
  return value;
});

const verifyMetadata = Effect.fn("ExampleContract.verifyMetadata")(function* (
  adminKey: Redacted.Redacted<string>,
) {
  const system = (name: string) =>
    query(`_system/${name}`, Redacted.value(adminKey));
  const providers = yield* system("frontend/listAuthProviders").pipe(
    Effect.flatMap(
      Schema.decodeUnknownEffect(
        Schema.Array(
          Schema.Struct({
            domain: Schema.String,
            applicationID: Schema.String,
          }),
        ),
      ),
    ),
  );
  NodeAssert.deepEqual(providers, [
    { domain: "https://issuer.invalid", applicationID: "example" },
  ]);
  const jobs = yield* system("frontend/listCronJobs").pipe(
    Effect.flatMap(
      Schema.decodeUnknownEffect(
        Schema.Array(
          Schema.Struct({
            name: Schema.String,
            cronSpec: Schema.Unknown,
            lastRun: Schema.NullOr(
              Schema.Struct({
                status: Schema.Struct({ type: Schema.Literal("success") }),
              }),
            ),
          }),
        ),
      ),
    ),
    Effect.repeat({
      until: (registered) =>
        Array.some(
          registered,
          (job) => job.name === "clear all notes" && job.lastRun !== null,
        ),
      schedule: Schedule.spaced("100 millis"),
    }),
    Effect.timeout("20 seconds"),
    Effect.map(Array.map(({ name, cronSpec }) => ({ name, cronSpec }))),
  );
  NodeAssert.deepEqual(
    new Set(Array.map(jobs, (job) => job.name)),
    new Set(["clear all notes", "insert default note"]),
  );
  const components = yield* system("frontend/components:list").pipe(
    Effect.flatMap(
      Schema.decodeUnknownEffect(
        Schema.Array(
          Schema.Struct({
            path: Schema.String,
            state: Schema.Literal("active"),
          }),
        ),
      ),
    ),
  );
  NodeAssert.deepEqual(
    new Set(Array.map(components, (component) => component.path)),
    new Set(["", "workpool", "workpool/batchWorker"]),
  );
  const { active } = yield* system("frontend/getSchemas").pipe(
    Effect.flatMap(
      Schema.decodeUnknownEffect(
        Schema.Struct({ active: Schema.fromJsonString(Schema.Unknown) }),
      ),
    ),
  );
  const api = yield* system("cli/modules:apiSpec").pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Schema.Unknown))),
  );
  const { moduleHashes } = yield* Push.getConfigHashes({ adminKey });
  for (const [modulePath, runtime] of [
    ["notes_and_random/notes.js", "isolate"],
    ["native.js", "isolate"],
    ["email.js", "node"],
  ]) {
    NodeAssert.ok(
      Array.some(
        moduleHashes,
        (module) =>
          module.path === modulePath && module.environment === runtime,
      ),
      modulePath,
    );
  }
  return { active, api: new Set(api), jobs: new Set(jobs) };
});

const publicQuery = (path: string) => Functions.query({ path, args: {} });

const checkError = (response: Functions.UdfResponse, expected: RegExp) => {
  NodeAssert.equal(response.status, "error");
  NodeAssert.ok(expected.test(response.errorMessage), `Expected ${expected}`);
};

export const verify = Effect.fn("ExampleContract.verify")(
  function* (adminKey: Redacted.Redacted<string>) {
    const metadata = yield* verifyMetadata(adminKey);
    const health = yield* HttpClient.get("http://127.0.0.1:3211/health").pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap((response) => response.text),
    );
    NodeAssert.equal(health, "OK");
    const subject = yield* publicQuery("native:subject");
    NodeAssert.equal(DeploymentChecks.success(subject), null);
    const identity = btoa(
      '{"issuer":"https://issuer.invalid","subject":"viewer"}',
    );
    const authenticated = yield* query(
      "native:subject",
      `${Redacted.value(adminKey)}:${identity}`,
    );
    NodeAssert.equal(authenticated, "viewer");
    const notes = "notes_and_random/notes";
    const insert = (text: number | string) =>
      Functions.mutation({ path: `${notes}:insert`, args: { text } });
    const invalidArgs = yield* insert(1);
    checkError(invalidArgs, /ArgumentValidationError/u);
    const invalidNote = yield* Functions.mutation({
      path: "native:invalidNote",
      args: {},
    });
    checkError(invalidNote, /schema|validator/iu);
    const invalidReturn = yield* publicQuery("native:invalidReturn");
    checkError(invalidReturn, /ReturnsValidationError/u);
    const failure = yield* publicQuery("native:fail");
    checkError(failure, /mapped failure/u);
    checkError(failure, /native\.ts:11:11/u);
    const noteId = yield* insert("match").pipe(
      Effect.map(DeploymentChecks.success),
    );
    NodeAssert.ok(typeof noteId === "string");
    const note = yield* publicQuery("native:findNote").pipe(
      Effect.map(DeploymentChecks.success),
    );
    NodeAssert.ok(
      Schema.is(
        Schema.Struct({
          _id: Schema.Literal(noteId),
          text: Schema.Literal("match"),
        }),
      )(note),
    );
    const internal = `${notes}:internalGetFirst`;
    const inaccessible = yield* publicQuery(internal);
    checkError(inaccessible, /public function/iu);
    const first = yield* query(internal, Redacted.value(adminKey));
    NodeAssert.notEqual(first, null);
    const publicFirst = yield* publicQuery(`${notes}:getFirst`);
    NodeAssert.deepEqual(first, DeploymentChecks.success(publicFirst));
    const inbox = yield* Functions.action({ path: "email:getInbox", args: {} });
    NodeAssert.deepEqual(DeploymentChecks.success(inbox), [
      {
        to: "test@example.com",
        subject: "Test email",
        body: "Test email body",
      },
    ]);
    yield* DeploymentChecks.exerciseWorkpool(adminKey);
    return metadata;
  },
  Effect.mapError(({ _tag }) => ({ _tag })),
);
