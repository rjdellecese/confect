import * as OpenApiGenerator from "@effect/openapi-generator/OpenApiGenerator";
import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as BunServices from "@effect/platform-bun/BunServices";
import * as Array from "effect/Array";
import * as Console from "effect/Console";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { pipe } from "effect/Function";
import type { OpenAPISpec } from "effect/http-api/OpenApi";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as JsonPatch from "effect/JsonPatch";
import * as JsonPointer from "effect/JsonPointer";
import type * as JsonSchema from "effect/JsonSchema";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Queue from "effect/Queue";
import * as Record from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as String from "effect/String";

/**
 * The convex/convex-backend commit that published {@link RELEASE}.
 *
 * **Details**
 *
 * Moving the pin means updating both and every document's `sha256`, then
 * regenerating with `bun scripts/platformApis.ts` and reviewing what changed in
 * the operations, success schemas, and documented error statuses before the
 * clients follow it. `--check` compares the checked-in modules with what the
 * pinned documents generate. Both fetch the documents from GitHub; builds and
 * tests use only the checked-in modules.
 */
const REVISION = "ed5a0c59fd906bceffc3b23b626ff624e0eaf1f1";
const RELEASE = "@convex-dev/platform@0.1.13";

/**
 * The license of the deployment and log-stream documents, whose terms each
 * generated module links to. The management document's license has no public
 * terms to link.
 */
const FSL_LICENSE = "LicenseRef-FSL-1.1-Apache-2.0";
const FSL_LICENSE_TERMS = "https://fsl.software/FSL-1.1-Apache-2.0.txt";

/**
 * A change to a document before generation. The value at `path` must match
 * `expected`, so that moving the pin fails here rather than silently changing
 * what the change applies to; `Schema.Undefined` expects no value, so that the
 * change adds one. Without a `replacement`, the value is removed.
 */
interface Adjustment {
  readonly path: string;
  readonly expected: Schema.Top;
  readonly replacement?: Schema.Json;
}

type ScalarBrand = string | { readonly schema: string; readonly brand: string };

interface Api {
  readonly document: "management" | "deployment" | "log-stream";
  readonly module: string;
  readonly version: string;
  readonly sha256: string;
  readonly adjustments: ReadonlyArray<Adjustment>;
  /**
   * Component schemas whose decoded type is branded. See {@link brand}.
   */
  readonly brands: ReadonlyArray<ScalarBrand>;
  /**
   * Component schemas to generate even though no operation uses them.
   */
  readonly includeSchemas?: ReadonlyArray<string>;
}

const Choice = Schema.Struct({ $ref: Schema.String });

const COMPONENT_PREFIX = "#/components/schemas/";

const StringSchema = Schema.Struct({ type: Schema.Literal("string") });

const NullableStringSchema = Schema.Struct({
  type: Schema.Tuple([Schema.Literal("string"), Schema.Literal("null")]),
});

/**
 * Adds a string component schema for an ID that the document types as a plain
 * string, so that the ID can be branded.
 */
const idComponent = (name: string, description: string): Adjustment => ({
  path: `/components/schemas/${name}`,
  expected: Schema.Undefined,
  replacement: { type: "string", description },
});

/**
 * Replaces a string at `path` with a reference to the component `name`.
 */
const referToId = (
  path: string,
  name: string,
  options?: { readonly nullable: true },
): Adjustment => {
  const reference = { $ref: `${COMPONENT_PREFIX}${name}` };
  return options?.nullable === true
    ? {
        path,
        expected: NullableStringSchema,
        replacement: { oneOf: [reference, { type: "null" }] },
      }
    : { path, expected: StringSchema, replacement: reference };
};

const deploymentNames: ReadonlyArray<Adjustment> = [
  idComponent(
    "DeploymentName",
    "The readable identifier of a deployment, like `playful-otter-123`.",
  ),
  ...Array.map(
    [
      "PlatformDeploymentResponse/oneOf/0/properties/name",
      "PlatformDeploymentResponse/oneOf/1/properties/name",
      "PlatformCustomDomainResponse/properties/deploymentName",
    ],
    (path) => referToId(`/components/schemas/${path}`, "DeploymentName"),
  ),
  ...Array.map(
    [
      "PlatformCreateProjectResponse/properties/deploymentName",
      "ProjectResponse/properties/prodDeploymentName",
      "ProjectResponse/properties/devDeploymentName",
    ],
    (path) =>
      referToId(`/components/schemas/${path}`, "DeploymentName", {
        nullable: true,
      }),
  ),
  ...Array.map(
    [
      "ProjectResponse/properties/prodDeploymentReference",
      "ProjectResponse/properties/devDeploymentReference",
    ],
    (path) =>
      referToId(`/components/schemas/${path}`, "DeploymentReference", {
        nullable: true,
      }),
  ),
];

const projectSlugInput: Adjustment = {
  // Setting a project's slug chooses a new one rather than referring to an
  // existing project, so it takes a plain string; responses return the
  // branded slug.
  path: "/components/schemas/PlatformUpdateProjectArgs/properties/slug",
  expected: Schema.Struct({
    oneOf: Schema.Tuple([
      Schema.Struct({ type: Schema.Literal("null") }),
      Schema.Struct({ $ref: Schema.Literal(`${COMPONENT_PREFIX}ProjectSlug`) }),
    ]),
  }),
  replacement: { type: ["string", "null"] },
};

const deploymentInfoIds: ReadonlyArray<Adjustment> = [
  idComponent(
    "ProjectSlug",
    "The shortened project name used in Convex Dashboard URLs.",
  ),
  idComponent(
    "DeploymentReference",
    "An identifier that uniquely identifies a deployment within its project.",
  ),
  referToId(
    "/components/schemas/DeploymentInfoResponse/oneOf/0/properties/projectSlug",
    "ProjectSlug",
    { nullable: true },
  ),
  referToId(
    "/components/schemas/DeploymentInfoResponse/oneOf/0/properties/reference",
    "DeploymentReference",
    { nullable: true },
  ),
  idComponent("UsageLimitId", "The `id` of a usage limit."),
  referToId(
    "/components/schemas/UsageLimitConfigResponse/properties/id",
    "UsageLimitId",
  ),
];

/**
 * Log stream types in the order of `CreateLogStreamResponse`'s variants.
 */
const LOG_STREAM_TYPES = [
  "webhook",
  "datadog",
  "axiom",
  "sentry",
  "postHogLogs",
  "postHogErrorTracking",
  "s3Export",
] as const;

const logStreamId = (type: string) => `${String.capitalize(type)}LogStreamId`;

const logStreamIds: ReadonlyArray<Adjustment> = [
  ...Array.flatMap(LOG_STREAM_TYPES, (type) => [
    idComponent(logStreamId(type), `The \`id\` of a \`${type}\` log stream.`),
    referToId(
      `/components/schemas/${String.capitalize(type)}LogStreamConfig/properties/id`,
      logStreamId(type),
    ),
  ]),
  referToId(
    "/components/schemas/CreateWebhookLogStreamResponse/properties/id",
    logStreamId("webhook"),
  ),
  // The other variants are inline, so each is checked to be the type its
  // position implies.
  ...Array.flatMap(Array.drop(LOG_STREAM_TYPES, 1), (type, index) => {
    const properties = `/components/schemas/CreateLogStreamResponse/oneOf/${index + 1}/properties`;
    return [
      {
        path: `${properties}/logStreamType`,
        expected: Schema.Struct({
          enum: Schema.Tuple([Schema.Literal(type)]),
        }),
        replacement: { type: "string", enum: [type] },
      },
      referToId(`${properties}/id`, logStreamId(type)),
    ];
  }),
];

const pagination = (next: Schema.Json, last: Schema.Json) => ({
  oneOf: [
    {
      type: "object",
      required: ["hasMore", "nextCursor"],
      properties: {
        hasMore: { const: true },
        nextCursor: next,
      },
    },
    {
      type: "object",
      required: ["hasMore"],
      properties: {
        hasMore: { const: false },
        nextCursor: last,
      },
    },
  ],
});

const cursorPagination: Adjustment = {
  // A page that reports more results carries the cursor for them. Requiring it
  // here makes a page without one fail to decode instead of typing
  // `nextCursor` as optional for every caller.
  path: "/components/schemas/PaginationMetadata",
  expected: Schema.Struct({
    required: Schema.Tuple([Schema.Literal("hasMore")]),
    properties: Schema.Struct({
      hasMore: Schema.Struct({ type: Schema.Literal("boolean") }),
      nextCursor: Schema.Struct({
        type: Schema.Tuple([Schema.Literal("string"), Schema.Literal("null")]),
      }),
    }),
  }),
  replacement: pagination(
    { type: "string", minLength: 1 },
    { type: ["string", "null"] },
  ),
};

const syncCursor = { $ref: `${COMPONENT_PREFIX}SyncCursor` };

const additionalTeamAuditActions = [
  "deployment:backups:configureSchedule",
  "deployment:backups:disableSchedule",
  "team:wildcardDomain:create",
  "team:wildcardDomain:delete",
] as const;

const extendReadActions = (
  path: string,
  actions: ReadonlyArray<string>,
): ReadonlyArray<Adjustment> =>
  Array.map(actions, (action) => ({
    path: `${path}/enum/-`,
    expected: Schema.Undefined,
    replacement: action,
  }));

const nonNegativeInt64 = { type: "integer", format: "int64", minimum: 0 };
const concurrencyStats = {
  $ref: `${COMPONENT_PREFIX}FunctionConcurrencyStats`,
};

const webhookEvent = (
  topic: string,
  fields: Readonly<Record<string, Schema.Json>>,
): Adjustment => ({
  path: "/components/schemas/LogStreamEvent/oneOf/-",
  expected: Schema.Undefined,
  replacement: {
    type: "object",
    required: ["topic", "timestamp", ...Record.keys(fields)],
    properties: {
      topic: { type: "string", enum: [topic] },
      timestamp: nonNegativeInt64,
      ...fields,
    },
  },
});

const timestamps = (
  required: ReadonlyArray<string>,
  nullable: ReadonlyArray<string>,
): ReadonlyArray<Adjustment> => {
  const reference = { $ref: `${COMPONENT_PREFIX}TimestampMillis` };
  return [
    {
      path: "/components/schemas/TimestampMillis",
      expected: Schema.Undefined,
      replacement: {
        type: "integer",
        format: "int64",
        description: "A timestamp in milliseconds since the Unix epoch.",
      },
    },
    ...Array.map(required, (path) => ({
      path: `/components/schemas/${path}`,
      expected: Schema.Struct({
        type: Schema.Literal("integer"),
        format: Schema.Literal("int64"),
      }),
      replacement: reference,
    })),
    ...Array.map(nullable, (path) => ({
      path: `/components/schemas/${path}`,
      expected: Schema.Struct({
        type: Schema.Tuple([Schema.Literal("integer"), Schema.Literal("null")]),
        format: Schema.Literal("int64"),
      }),
      replacement: { oneOf: [reference, { type: "null" }] },
    })),
  ];
};

const apis: ReadonlyArray<Api> = [
  {
    document: "management",
    module: "ManagementApi",
    version: "1.0.0",
    sha256: "1a7c4dbb62135775fca3fe772d430158e85af39d5886d8997e51692d40600d78",
    brands: [
      "TeamId",
      "ProjectId",
      "DeploymentId",
      "MemberId",
      "CustomRoleId",
      "AccessTokenId",
      "DeploymentName",
      "DeploymentReference",
      "TeamSlug",
      "ProjectName",
      "ProposedTeamName",
      "TeamName",
      "DeviceName",
      "PreviewDeploymentIdentifier",
      "DeployKeyName",
      "DeployKey",
      "ReferralCode",
      "DeploymentUrl",
      "AccessToken",
      "AiGatewayJwt",
      "TimestampMillis",
      "ProjectSlug",
    ],
    adjustments: [
      {
        path: "/paths/~1teams~1{team_id}~1deployments~1{deployment_name}~1recover",
        expected: Schema.Json,
      },
      {
        path: "/paths/~1projects~1{project_id}~1list_deleted_deployments",
        expected: Schema.Json,
      },
      cursorPagination,
      ...deploymentNames,
      ...timestamps(
        [
          "AuditLogEventResponse/properties/createTime",
          "CustomRoleResponse/properties/createTime",
          "DeletedDeployment/properties/deletedAt",
          "DeletedProject/properties/deletedAt",
          "PersonalAccessTokenResponse/properties/creationTime",
          "PlatformCustomDomainResponse/properties/creationTime",
          "PlatformDeployKeyResponse/properties/creationTime",
          "PlatformDeploymentResponse/oneOf/0/properties/createTime",
          "PlatformDeploymentResponse/oneOf/1/properties/createTime",
          "PlatformTokenDetailsResponse/oneOf/0/properties/createTime",
          "PlatformTokenDetailsResponse/oneOf/1/properties/createTime",
          "ProjectResponse/properties/createTime",
          "TeamAccessTokenResponse/properties/creationTime",
        ],
        [
          "PersonalAccessTokenResponse/properties/expiresAt",
          "PlatformDeployKeyResponse/properties/expiresAt",
          "PlatformDeploymentResponse/oneOf/0/properties/expiresAt",
          "PlatformDeploymentResponse/oneOf/0/properties/lastDeployTime",
          "TeamAccessTokenResponse/properties/expiresAt",
        ],
      ),
      idComponent("DeploymentUrl", "The cloud URL of a deployment."),
      referToId(
        "/components/schemas/PlatformDeploymentResponse/oneOf/0/properties/deploymentUrl",
        "DeploymentUrl",
      ),
      referToId(
        "/components/schemas/PlatformCreateProjectResponse/properties/deploymentUrl",
        "DeploymentUrl",
        { nullable: true },
      ),
      idComponent("DeployKeyName", "The non-secret name of a deploy key."),
      referToId(
        "/components/schemas/PlatformDeployKeyResponse/properties/name",
        "DeployKeyName",
      ),
      referToId(
        "/components/schemas/PlatformCreateDeployKeyArgs/properties/name",
        "DeployKeyName",
      ),
      referToId(
        "/components/schemas/PlatformCreatePreviewDeployKeyArgs/properties/name",
        "DeployKeyName",
      ),
      idComponent("AccessToken", "An issued access token."),
      referToId(
        "/components/schemas/CreatePersonalAccessTokenResponse/properties/accessToken",
        "AccessToken",
      ),
      referToId(
        "/components/schemas/CreateTeamAccessTokenResponse/properties/accessToken",
        "AccessToken",
      ),
      idComponent("AiGatewayJwt", "A signed AI gateway token."),
      referToId(
        "/components/schemas/MintLocalAiGatewayJwtResponse/properties/token",
        "AiGatewayJwt",
      ),
      projectSlugInput,
      ...extendReadActions(
        "/components/schemas/AuditLogEventResponse/properties/action",
        additionalTeamAuditActions,
      ),
      ...extendReadActions(
        "/paths/~1teams~1{team_id}~1list_audit_log_events/get/parameters/4/schema",
        additionalTeamAuditActions,
      ),
      {
        path: "/components/schemas/CustomRoleResponse/properties/statements/items",
        expected: Schema.Struct({
          $ref: Schema.Literal("#/components/schemas/RoleStatement"),
        }),
        replacement: {
          type: "object",
          required: ["effect", "actions", "resource"],
          properties: {
            effect: { $ref: "#/components/schemas/RoleStatementEffect" },
            resource: { type: "string" },
            actions: {
              oneOf: [
                { $ref: "#/components/schemas/RoleStatementWildcardAction" },
                {
                  type: "array",
                  items: {
                    oneOf: [
                      { $ref: "#/components/schemas/RoleStatementAction" },
                      {
                        type: "string",
                        enum: [
                          ...additionalTeamAuditActions,
                          "team:wildcardDomain:view",
                        ],
                      },
                    ],
                  },
                },
              ],
            },
          },
        },
      },
      {
        // A key issued by a newer Convex release may report actions this
        // document does not list. Only the metadata read accepts them;
        // creating a key still takes the listed actions.
        path: "/components/schemas/PlatformDeployKeyResponse/properties/allowedActions/items",
        expected: Schema.Struct({
          type: Schema.Literal("string"),
          enum: Schema.Array(Schema.String),
        }),
        replacement: { type: "string" },
      },
    ],
  },
  {
    document: "deployment",
    module: "DeploymentApi",
    version: "1.0.0",
    sha256: "a771619516ffe0cf5d2a38943feabd3d51980070ec92d289c34c91d5f71ab3e0",
    brands: [
      "TeamId",
      "ProjectId",
      "DeploymentId",
      "MemberId",
      "AccessTokenId",
      "ProjectSlug",
      "DeploymentReference",
      "UsageLimitId",
      "SyncId",
      "ProjectName",
      "DeploymentUrl",
      "SiteUrl",
      "SyncCursor",
      { schema: "NextSyncCursor", brand: "SyncCursor" },
      "ComponentPath",
      "TableName",
      "WebhookSecret",
      "TimestampMillis",
      ...Array.map(LOG_STREAM_TYPES, logStreamId),
    ],
    adjustments: [
      {
        path: "/paths/~1update_environment_variables_dry_run",
        expected: Schema.Json,
      },
      { path: "/paths/~1imports~1{id}", expected: Schema.Json },
      ...Array.map(
        [
          "ImportJob",
          "ImportJobState",
          "ImportPlan",
          "ImportPlanTable",
          "ImportResult",
          "ImportError",
          "ImportProgress",
          "UpdateEnvVarsDryRunRequest",
        ],
        (name) => ({
          path: `/components/schemas/${name}`,
          expected: Schema.Json,
        }),
      ),
      cursorPagination,
      ...deploymentInfoIds,
      ...timestamps(
        [
          "ActiveDataSync/properties/lastUpdated",
          "DeploymentAuditLogEventResponse/properties/createTime",
        ],
        [],
      ),
      idComponent("ProjectName", "The display name of a project."),
      referToId(
        "/components/schemas/DeploymentInfoResponse/oneOf/0/properties/projectName",
        "ProjectName",
        { nullable: true },
      ),
      idComponent("DeploymentUrl", "The cloud URL of a deployment."),
      referToId(
        "/components/schemas/GetCanonicalUrlsResponse/properties/convexCloudUrl",
        "DeploymentUrl",
      ),
      idComponent("SiteUrl", "The URL for HTTP actions."),
      referToId(
        "/components/schemas/GetCanonicalUrlsResponse/properties/convexSiteUrl",
        "SiteUrl",
      ),
      idComponent("SyncCursor", "A continuation cursor for a data sync."),
      {
        path: "/components/schemas/NextSyncCursor",
        expected: Schema.Undefined,
        replacement: { type: "string", minLength: 1 },
      },
      {
        path: "/components/schemas/DataSyncResponse/properties/pagination",
        expected: Schema.Struct({
          $ref: Schema.Literal(`${COMPONENT_PREFIX}PaginationMetadata`),
        }),
        replacement: pagination(
          { $ref: `${COMPONENT_PREFIX}NextSyncCursor` },
          { oneOf: [syncCursor, { type: "null" }] },
        ),
      },
      referToId(
        "/components/schemas/DataSyncArgs/properties/cursor",
        "SyncCursor",
        { nullable: true },
      ),
      idComponent("ComponentPath", "The path of a component in a deployment."),
      referToId(
        "/components/schemas/DataSyncValue/properties/component",
        "ComponentPath",
      ),
      referToId(
        "/components/schemas/DataSyncTruncate/properties/component",
        "ComponentPath",
      ),
      referToId(
        "/components/schemas/ActiveDataSyncSnapshotting/properties/currentComponent",
        "ComponentPath",
      ),
      idComponent("TableName", "The name of a table in a component."),
      referToId(
        "/components/schemas/DataSyncValue/properties/table",
        "TableName",
      ),
      referToId(
        "/components/schemas/DataSyncTruncate/properties/table",
        "TableName",
      ),
      referToId(
        "/components/schemas/ActiveDataSyncSnapshotting/properties/currentTable",
        "TableName",
      ),
      idComponent("WebhookSecret", "The HMAC secret for a webhook."),
      referToId(
        "/components/schemas/WebhookLogStreamConfig/properties/hmacSecret",
        "WebhookSecret",
      ),
      referToId(
        "/components/schemas/CreateWebhookLogStreamResponse/properties/hmacSecret",
        "WebhookSecret",
      ),
      referToId(
        "/components/schemas/RotateLogStreamSecretResponse/oneOf/0/properties/hmacSecret",
        "WebhookSecret",
      ),
      ...logStreamIds,
      ...extendReadActions(
        "/components/schemas/DeploymentAuditLogEventResponse/properties/action",
        [
          "request_snapshot_import",
          "confirm_snapshot_import",
          "cancel_snapshot_import",
        ],
      ),
      {
        // A selection maps names to choices beside a fixed `_other` key. Effect
        // index signatures also apply to declared keys, so the generator
        // rejects that shape. packages/platform/src/internal/Selection.ts
        // validates and converts selections; here they are JSON objects.
        path: "/components/schemas/Selection",
        expected: Schema.Struct({
          required: Schema.Tuple([Schema.Literal("_other")]),
          additionalProperties: Choice,
        }),
        replacement: { type: "object", additionalProperties: {} },
      },
      ...Array.map(
        ["ComponentSelection", "TableSelection", "ColumnSelection"],
        (name) => ({
          path: `/components/schemas/${name}`,
          expected: Schema.Json,
        }),
      ),
    ],
  },
  {
    document: "log-stream",
    module: "LogStreamApi",
    version: "2.0.0",
    sha256: "f97f52f164e318b788a3d2ad742406c930899294da12878b4c4160c420fd537a",
    brands: [],
    adjustments: [
      {
        path: "/components/schemas/FunctionConcurrencyStats",
        expected: Schema.Undefined,
        replacement: {
          type: "object",
          required: ["num_running", "num_queued"],
          properties: {
            num_running: nonNegativeInt64,
            num_queued: nonNegativeInt64,
          },
        },
      },
      webhookEvent("concurrency_stats", {
        query: concurrencyStats,
        mutation: concurrencyStats,
        action: concurrencyStats,
        node_action: concurrencyStats,
        http_action: concurrencyStats,
      }),
      webhookEvent("log_stream_egress", { egress_bytes: nonNegativeInt64 }),
    ],
    includeSchemas: ["LogStreamEvent"],
  },
];

const open = <Fields extends Schema.Struct.Fields>(fields: Fields) =>
  Schema.StructWithRest(Schema.Struct(fields), [
    Schema.Record(Schema.String, Schema.Json),
  ]);

const Operation = open({
  responses: Schema.Record(
    Schema.String,
    open({ content: Schema.optionalKey(Schema.Json) }),
  ),
});

/**
 * The parts of an OpenAPI document this script reads. Everything else passes
 * through to the generator unchanged.
 */
export const Document = open({
  openapi: Schema.Literal("3.1.0"),
  info: open({
    version: Schema.String,
    license: open({ identifier: Schema.String }),
  }),
  paths: Schema.Record(Schema.String, Schema.Record(Schema.String, Operation)),
  components: open({ schemas: Schema.Record(Schema.String, Schema.Json) }),
});

export type Document = typeof Document.Type;

/**
 * An object schema that an `allOf` can merge: it lists its properties and
 * leaves `additionalProperties` unspecified or `false`. Convex closes a part
 * whose fields it rejects extra keys beside, but those keys include the other
 * parts' fields, so the merged object names them all and is closed in turn.
 */
const Part = Schema.Struct({
  type: Schema.Literal("object"),
  properties: Schema.Record(Schema.String, Schema.Json),
  required: Schema.String.pipe(Schema.Array, Schema.optionalKey),
  additionalProperties: Schema.optionalKey(Schema.Literal(false)),
});

const Composition = open({ allOf: Schema.Array(Schema.Json) });

const Reference = Schema.Struct({
  $ref: Schema.TemplateLiteral([COMPONENT_PREFIX, Schema.String]),
});

/**
 * A pinned document that no longer has the shape this script relies on.
 */
export class UnexpectedDocument extends Schema.TaggedError<UnexpectedDocument>()(
  "UnexpectedDocument",
  { document: Schema.String, reason: Schema.String },
) {
  override get message(): string {
    return `${this.document}-openapi.json: ${this.reason}`;
  }
}

/**
 * A checked-in module that differs from what the pinned document generates.
 */
export class StaleModule extends Schema.TaggedError<StaleModule>()(
  "StaleModule",
  { path: Schema.String },
) {
  override get message(): string {
    return `${this.path} is stale; run bun scripts/platformApis.ts`;
  }
}

/**
 * An argument other than `--check`.
 */
export class UnknownArgument extends Schema.TaggedError<UnknownArgument>()(
  "UnknownArgument",
  { argument: Schema.String },
) {
  override get message(): string {
    return `Unknown argument ${this.argument}. Usage: bun scripts/platformApis.ts [--check]`;
  }
}

const isJsonArray = (json: Schema.Json): json is Schema.JsonArray =>
  Array.isArray(json);

const isJsonObject = (json: Schema.Json): json is Schema.JsonObject =>
  typeof json === "object" && json !== null && !isJsonArray(json);

const valueAt = (json: Schema.Json, path: string): Option.Option<Schema.Json> =>
  Array.reduce(
    Array.map(
      Array.drop(String.split("/")(path), 1),
      JsonPointer.unescapeToken,
    ),
    Option.some(json),
    (current, token) =>
      Option.flatMap(current, (value) => {
        if (isJsonArray(value)) {
          return /^(?:0|[1-9]\d*)$/.test(token)
            ? Array.get(value, Number(token))
            : Option.none();
        }
        return isJsonObject(value) && Predicate.hasProperty(value, token)
          ? Option.fromUndefinedOr(value[token])
          : Option.none();
      }),
  );

/**
 * Applies each adjustment whose value still matches what it expects.
 */
export const adjust = (
  document: Schema.Json,
  adjustments: ReadonlyArray<Adjustment>,
): Result.Result<Schema.Json, string> =>
  Result.map(
    Result.all(
      Array.map(
        adjustments,
        ({
          path,
          expected,
          replacement,
        }): Result.Result<JsonPatch.JsonPatchOperation, string> => {
          const value = Option.getOrUndefined(valueAt(document, path));
          if (!Schema.is(expected)(value)) {
            return Result.fail(`${path} no longer has the expected shape`);
          }
          if (replacement === undefined) {
            return Result.succeed({ op: "remove", path });
          }
          return Result.succeed({
            op: value === undefined ? "add" : "replace",
            path,
            value: replacement,
          });
        },
      ),
    ),
    (operations) => JsonPatch.apply(operations, document),
  );

const acceptAnySuccessOf = (
  operation: typeof Operation.Type,
  name: string,
): Result.Result<typeof Operation.Type, string> =>
  Result.gen(function* () {
    const successes = Array.filter(
      Record.toEntries(operation.responses),
      ([status]) => /^2\d\d$/.test(status),
    );
    if (!Array.isArrayNonEmpty(successes) || successes.length > 1) {
      return yield* Result.fail(
        `${name} documents ${successes.length} success responses`,
      );
    }
    const [status, response] = successes[0];
    return response.content === undefined
      ? {
          ...operation,
          responses: {
            ...Record.remove(operation.responses, status),
            "2XX": response,
          },
        }
      : operation;
  });

/**
 * Declares each bodiless success response as the `2XX` range. The generator
 * accepts any 2xx status for an operation whose success has a body, but only
 * the documented status for one without, so this treats both alike.
 */
export const acceptAnySuccess = (
  document: Document,
): Result.Result<Document, string> =>
  Result.gen(function* () {
    const paths = yield* Result.all(
      Record.map(document.paths, (item, path) =>
        Result.all(
          Record.map(item, (operation, method) =>
            acceptAnySuccessOf(operation, `${method} ${path}`),
          ),
        ),
      ),
    );
    return { ...document, paths };
  });

const NullSchema = Schema.Struct({ type: Schema.Literal("null") });
const TypeList = open({ type: Schema.Array(Schema.String) });
const Choices = open({ oneOf: Schema.Array(Schema.Json) });
const QueryParameter = open({
  in: Schema.Literal("query"),
  schema: Schema.Json,
});

const withoutNullType = ({
  type,
  ...rest
}: typeof TypeList.Type): Schema.Json => {
  const types = Array.filter(type, (name) => name !== "null");
  const [only, ...others] = types;
  return {
    ...rest,
    type: only !== undefined && others.length === 0 ? only : types,
  };
};

const withoutNullChoice = ({
  oneOf,
  ...rest
}: typeof Choices.Type): Schema.Json => {
  const choices = Array.filter(
    oneOf,
    (choice) => !Schema.is(NullSchema)(choice),
  );
  const [only, ...others] = choices;
  return only !== undefined && others.length === 0 && isJsonObject(only)
    ? Record.union(rest, only, (_, choice) => choice)
    : { ...rest, oneOf: choices };
};

const nonNull = (schema: Schema.Json): Schema.Json => {
  if (Schema.is(TypeList)(schema)) {
    return withoutNullType(schema);
  }
  return Schema.is(Choices)(schema) ? withoutNullChoice(schema) : schema;
};

const nonNullQuery = (parameter: typeof QueryParameter.Type): Schema.Json => ({
  ...parameter,
  schema: nonNull(parameter.schema),
});

const omitNull = (parameter: Schema.Json): Schema.Json =>
  Schema.is(QueryParameter)(parameter) ? nonNullQuery(parameter) : parameter;

/**
 * Removes `null` from each query parameter's schema. Convex's documents mark
 * some optional query parameters as nullable, but a query string can only omit
 * a parameter: a `null` value would be sent as the string `"null"`.
 */
export const omitNullQueryValues = (document: Document): Document => ({
  ...document,
  paths: Record.map(document.paths, (item) =>
    Record.map(item, (operation) =>
      operation.parameters !== undefined && isJsonArray(operation.parameters)
        ? {
            ...operation,
            parameters: Array.map(operation.parameters, omitNull),
          }
        : operation,
    ),
  ),
});

/**
 * Replaces each `allOf` with one object schema holding the properties of all
 * its parts. Read literally, each part accepts any other key, which the
 * generator types as an index signature; a merged object names exactly the
 * documented fields once {@link closeObject} closes it.
 */
export const mergeAllOf = (
  document: Document,
): Result.Result<Schema.Json, string> => {
  const { schemas } = document.components;
  const part = (json: Schema.Json) => {
    const ref = Schema.is(Reference)(json) ? json.$ref : undefined;
    const target =
      ref === undefined
        ? Option.some(json)
        : Record.get(schemas, String.slice(COMPONENT_PREFIX.length)(ref));
    return Option.isSome(target) && Schema.is(Part)(target.value)
      ? Result.succeed(target.value)
      : Result.fail(
          `${ref ?? "an inline allOf part"} is not an object schema that lists its properties and leaves additionalProperties unspecified or false`,
        );
  };
  const merge = (node: typeof Composition.Type) =>
    Result.flatMap(Result.all(Array.map(node.allOf, part)), (parts) => {
      const keys = Array.flatMap(parts, (each) => Record.keys(each.properties));
      const repeated = Array.findFirst(
        keys,
        (key, index) => keys.indexOf(key) !== index,
      );
      if (Option.isSome(repeated)) {
        return Result.fail(`allOf parts both declare ${repeated.value}`);
      }
      const { allOf: _, ...rest } = node;
      return Result.succeed({
        ...rest,
        type: "object",
        properties: Array.reduce(parts, {}, (properties, each) => ({
          ...properties,
          ...each.properties,
        })),
        required: Array.flatMap(parts, (each) => each.required ?? []),
      });
    });
  const visit = (json: Schema.Json): Result.Result<Schema.Json, string> => {
    if (isJsonArray(json)) {
      return Result.all(Array.map(json, visit));
    }
    if (!isJsonObject(json)) {
      return Result.succeed(json);
    }
    const merged = Schema.is(Composition)(json)
      ? merge(json)
      : Result.succeed(json);
    return Result.flatMap(merged, (object) =>
      Result.all(Record.map(object, visit)),
    );
  };
  return visit(document);
};

/**
 * Closes an object schema that lists its properties but leaves
 * `additionalProperties` unspecified. The generator calls it for every schema.
 */
export const closeObject = (
  schema: JsonSchema.JsonSchema,
): JsonSchema.JsonSchema =>
  schema.type === "object" &&
  schema.properties !== undefined &&
  schema.additionalProperties === undefined
    ? { ...schema, additionalProperties: false }
    : schema;

/**
 * Brands the decoded type of each named component schema as
 * `@confect/platform/<name>`, so that one kind of ID can't stand in for
 * another.
 *
 * **Details**
 *
 * JSON Schema has no brands, and `Schema.brand` leaves no trace in the
 * representation the generator compiles, so this rewrites the generated module.
 * Each named definition gains `Schema.brand`, and its type becomes the branded
 * schema's. The generator wraps some references in `Schema.suspend`, annotated
 * as a codec whose encoded type equals its decoded type; a brand makes them
 * differ, so each such reference takes its encoded type from its target.
 */
export const brand = (
  source: string,
  names: ReadonlyArray<ScalarBrand>,
): Result.Result<string, string> =>
  Result.map(
    Array.reduce<ScalarBrand, Result.Result<string, string>>(
      names,
      Result.succeed(source),
      (result, scalar) =>
        Result.flatMap(result, (module) => {
          const name = typeof scalar === "string" ? scalar : scalar.schema;
          const identifier = typeof scalar === "string" ? scalar : scalar.brand;
          const definition = new RegExp(
            `^export type ${name} = (?:number|string)(\\n+)export const ${name} = (.+)$`,
            "m",
          );
          return definition.test(module)
            ? Result.succeed(
                String.replace(
                  definition,
                  `export type ${name} = typeof ${name}.Type$1export const ${name} = $2.pipe(Schema.brand("@confect/platform/${identifier}"))`,
                )(module),
              )
            : Result.fail(`${name} is not a generated number or string schema`);
        }),
    ),
    String.replaceAll(
      /Schema\.suspend\(\(\): Schema\.Codec<(\w+)> => \1\)/g,
      "Schema.suspend((): Schema.Codec<$1, typeof $1.Encoded> => $1)",
    ),
  );

/**
 * Prepares a pinned document for the generator.
 */
export const prepare = (
  api: Api,
  json: Schema.Json,
): Result.Result<Schema.Json, UnexpectedDocument> =>
  Result.mapError(
    Result.gen(function* () {
      const adjusted = yield* adjust(json, api.adjustments);
      const document = yield* Result.mapError(
        Schema.decodeUnknownResult(Document)(adjusted),
        (error) => error.message,
      );
      if (document.info.version !== api.version) {
        return yield* Result.fail(
          `expected version ${api.version}, found ${document.info.version}`,
        );
      }
      const accepted = yield* acceptAnySuccess(omitNullQueryValues(document));
      return yield* mergeAllOf(accepted);
    }),
    (reason) => UnexpectedDocument.make({ document: api.document, reason }),
  );

/**
 * @internal
 */
export const fetchDocument = Effect.fn("PlatformApis.fetchDocument")(function* (
  api: Pick<Api, "document" | "sha256">,
) {
  const client = (yield* HttpClient.HttpClient).pipe(
    HttpClient.filterStatusOk,
    HttpClient.withScope,
  );
  const buffer = yield* client
    .get(
      `https://raw.githubusercontent.com/convex/convex-backend/${REVISION}/npm-packages/@convex-dev/platform/${api.document}-openapi.json`,
    )
    .pipe(
      Effect.flatMap((response) => response.arrayBuffer),
      Effect.scoped,
    );
  const bytes = new Uint8Array(buffer);
  const digest = yield* Digest.Digest;
  const sha256 = yield* digest.digestHex(Digest.sha256, bytes);
  if (sha256 !== api.sha256) {
    return yield* UnexpectedDocument.make({
      document: api.document,
      reason: `sha256 is ${sha256}, expected ${api.sha256}`,
    });
  }
  return yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Json))(
    new TextDecoder().decode(bytes),
  ).pipe(
    Effect.mapError((error) =>
      UnexpectedDocument.make({
        document: api.document,
        reason: error.message,
      }),
    ),
  );
});

const typedTransport = (
  source: string,
  module: string,
): Result.Result<string, string> => {
  const make =
    /export const make = <E, R>\(([\s\S]*?)options: (\{[\s\S]*?\}) = \{\}\n\): (\w+Api)<E, R> => \{/;
  const response =
    /^ {2}const withResponse = [\s\S]*?(?=^ {2}const __encodePathParam = )/m;
  const error =
    /class (\w+ApiErrorImpl) extends Data\.Error<\{[\s\S]*?\}> \{\}/;
  if (!make.test(source) || !response.test(source) || !error.test(source)) {
    return Result.fail(`Unexpected ${module} transport template`);
  }
  const typed = pipe(
    source,
    String.replace(
      make,
      "export function make<E, R>($1options?: $2\n): $3<E, R>\nexport function make<E, R>($1options: $2 = {}\n): Transport.Implementation<$3<E, R>> {",
    ),
    String.replace(
      response,
      "  const withResponse = Transport.withResponse(httpClient, options)\n",
    ),
    String.replaceAll(/(options\??\.params(?:\?\.)?\["\w+"\]) as any/g, "$1"),
    String.replace(
      error,
      `class $1<Tag extends string, E> extends Data.Error<${module}Error<string, unknown>> {
  declare readonly _tag: Tag
  declare readonly cause: E
  constructor(error: ${module}Error<Tag, E>) {
    super(error)
  }
}`,
    ),
    String.replace(/ {2}\}\) as any\s*$/, "  })\n"),
  );
  if (/\bas any\b|:\s*any\b|Effect\.Effect<any/.test(typed)) {
    return Result.fail(`Untyped ${module} transport`);
  }
  return Result.succeed(
    `import * as Transport from "../Transport.js"\n${typed}`,
  );
};

const generate = Effect.fn("PlatformApis.generate")(function* (api: Api) {
  const json = yield* fetchDocument(api);
  const spec: unknown = yield* Effect.fromResult(prepare(api, json));
  const generator = yield* OpenApiGenerator.OpenApiGenerator;
  const warnings = yield* Queue.unbounded<string>();
  const source = yield* generator.generate(spec as OpenAPISpec, {
    name: api.module,
    format: "httpclient",
    includeSchemas: api.includeSchemas,
    onEnter: closeObject,
    onWarning: (warning) => {
      Queue.offerUnsafe(warnings, OpenApiGenerator.formatWarning(warning));
    },
  });
  const warning = yield* Queue.poll(warnings);
  if (Option.isSome(warning)) {
    return yield* UnexpectedDocument.make({
      document: api.document,
      reason: warning.value,
    });
  }
  const branded = yield* brand(source, api.brands).pipe(
    Result.mapError((reason) =>
      UnexpectedDocument.make({ document: api.document, reason }),
    ),
    Effect.fromResult,
  );
  const { info } = yield* Schema.decodeUnknownResult(Document)(json).pipe(
    Result.mapError((error) =>
      UnexpectedDocument.make({
        document: api.document,
        reason: error.message,
      }),
    ),
    Effect.fromResult,
  );
  const header = [
    "// Generated by bun scripts/platformApis.ts (pass --check to verify). Do not edit.",
    `// Derived from ${api.document}-openapi.json (OpenAPI document v${info.version}) at`,
    `// convex/convex-backend@${REVISION}, the ${RELEASE} release.`,
    `// Source: Convex, Inc.; specification license: ${info.license.identifier}.`,
    ...(info.license.identifier === FSL_LICENSE
      ? [`// License terms: ${FSL_LICENSE_TERMS}`]
      : []),
    "",
  ];
  const models = Array.filter(
    String.split("\n")(branded),
    (line) =>
      /^export type \w+ = /.test(line) &&
      !/^export type \w+(?:PathParams|RequestJson|\d{3}) = /.test(line),
  );
  if (api.document === "log-stream") {
    return [
      {
        name: api.module,
        source: Array.join(
          [
            ...header,
            'import type * as Schema from "effect/Schema"',
            "",
            ...models,
            "",
          ],
          "\n",
        ),
      },
    ];
  }
  const transport = yield* typedTransport(branded, api.module).pipe(
    Result.mapError((reason) =>
      UnexpectedDocument.make({ document: api.document, reason }),
    ),
    Effect.fromResult,
  );
  return [
    {
      name: api.module,
      source: Array.join(
        [...header, String.replaceAll(/ +$/gm, "")(transport)],
        "\n",
      ),
    },
    {
      name: String.replace(/Api$/, "Models")(api.module),
      source: Array.join(
        [
          ...header,
          'import type * as Schema from "effect/Schema"',
          `import type * as Contract from "./${api.module}.js"`,
          "",
          ...Array.map(
            models,
            String.replace(
              / = typeof (\w+)\.Type$/,
              " = typeof Contract.$1.Type",
            ),
          ),
          "",
        ],
        "\n",
      ),
    },
  ];
});

/**
 * Generates every module, or with `check`, fails when a checked-in module
 * differs from what its pinned document generates.
 */
export const platformApis = Effect.fn("PlatformApis.run")(function* (options: {
  readonly check: boolean;
}) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const directory = yield* path.fromFileUrl(
    new URL("../packages/platform/src/internal/_generated/", import.meta.url),
  );
  const modules = yield* Effect.forEach(apis, generate, {
    concurrency: "unbounded",
  });
  for (const module of Array.flatten(modules)) {
    const file = path.join(directory, `${module.name}.ts`);
    if (!options.check) {
      yield* fs.writeFileString(file, module.source);
    } else if ((yield* fs.readFileString(file)) !== module.source) {
      return yield* StaleModule.make({
        path: path.relative(process.cwd(), file),
      });
    }
  }
  yield* Console.log(
    options.check
      ? "platform API modules are current"
      : "generated platform API modules",
  );
});

export const platformApisMain = Effect.fn("PlatformApis.main")(function* (
  args: ReadonlyArray<string>,
) {
  const unknown = Array.findFirst(args, (argument) => argument !== "--check");
  if (Option.isSome(unknown)) {
    return yield* UnknownArgument.make({ argument: unknown.value });
  }
  yield* platformApis({ check: Array.contains(args, "--check") });
});

if (import.meta.main) {
  platformApisMain(Bun.argv.slice(2)).pipe(
    Effect.provide([
      OpenApiGenerator.layerTransformerSchema,
      FetchHttpClient.layer,
      Digest.layerWebCrypto,
      BunServices.layer,
    ]),
    BunRuntime.runMain,
  );
}
