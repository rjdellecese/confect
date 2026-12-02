import type * as Schema from "effect/Schema";
import * as DeploymentApi from "./internal/_generated/DeploymentApi.js";

/**
 * A log stream's destination type, such as `"webhook"` or `"datadog"`.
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
 * Returns the schema for the `id` of a log stream of type `type`. Each type has
 * its own brand, so a webhook stream's ID can't be passed where a Datadog
 * stream's is.
 *
 * **Example** (Branding a webhook stream's ID)
 *
 * ```ts
 * import { LogStreamId } from "@confect/platform";
 *
 * const webhookId = LogStreamId.LogStreamId("webhook").make("stream-id");
 * ```
 *
 * @category Schemas
 *
 * @param type - The log stream's destination type.
 */
export const LogStreamId = <Type extends LogStreamType>(
  type: Type,
): (typeof schemas)[Type] => schemas[type];

/**
 * The `id` of a log stream of type `Type`, or of any type when `Type` is
 * omitted.
 *
 * @category Models
 */
export type LogStreamId<Type extends LogStreamType = LogStreamType> = Extract<
  DeploymentApi.LogStreamConfig,
  { readonly logStreamType: Type }
>["id"];
