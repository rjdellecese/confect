import type * as Schema from "effect/Schema";
import * as DeploymentApi from "./internal/_generated/DeploymentApi.js";

/**
 * An integration's destination type, such as `"webhook"`, `"datadog"`, or
 * `"s3Export"`. Convex still names the field `logStreamType`, after the log
 * streams that integrations grew out of.
 *
 * @category Models
 */
export type LogStreamType = DeploymentApi.LogStreamConfig["logStreamType"];

const schemas = {
  webhook: DeploymentApi.WebhookLogStreamId,
  datadog: DeploymentApi.DatadogLogStreamId,
  axiom: DeploymentApi.AxiomLogStreamId,
  sentry: DeploymentApi.SentryLogStreamId,
  postHogLogs: DeploymentApi.PostHogLogsLogStreamId,
  postHogErrorTracking: DeploymentApi.PostHogErrorTrackingLogStreamId,
  s3Export: DeploymentApi.S3ExportLogStreamId,
} satisfies {
  readonly [Type in LogStreamType]: Schema.Codec<LogStreamId<Type>, string>;
};

/**
 * Returns the schema for the `id` of an integration of type `type`. Each type
 * has its own brand, so a webhook's ID can't be passed where a Datadog
 * integration's is.
 *
 * **Example** (Branding a webhook's ID)
 *
 * ```ts
 * import { LogStreamId } from "@confect/platform";
 *
 * const webhookId = LogStreamId.LogStreamId("webhook").make("stream-id");
 * ```
 *
 * @category Schemas
 *
 * @param type - The integration's destination type.
 */
export const LogStreamId = <Type extends LogStreamType>(
  type: Type,
): (typeof schemas)[Type] => schemas[type];

/**
 * The `id` of an integration of type `Type`, or of any type when `Type` is
 * omitted.
 *
 * @category Models
 */
export type LogStreamId<Type extends LogStreamType = LogStreamType> = Extract<
  DeploymentApi.LogStreamConfig,
  { readonly logStreamType: Type }
>["id"];
