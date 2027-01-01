import * as PlatformError from "@confect/platform/PlatformError";
import type * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import * as RuntimeMarker from "./RuntimeMarker";

type Module = typeof PlatformError;

/**
 * One Convex error code that `PlatformError` names.
 */
export interface Named {
  /**
   * The tag of the error that names the code.
   */
  readonly tag: string;
  /**
   * The status Convex sends with the code.
   */
  readonly status: number;
  /**
   * Returns `true` when the value is the error that names the code.
   */
  readonly is: (u: unknown) => boolean;
  /**
   * Checks the error's runtime marker against `copy`, another evaluation of the
   * module.
   */
  readonly verify: (copy: Module) => Effect.Effect<void, Schema.SchemaError>;
}

const coded = <const C extends string>(
  code: C,
  tag: string,
  status: number,
  pick: (module: Module) => RuntimeMarker.MarkedErrorClass<{
    readonly operation: string;
    readonly status: number;
    readonly code: C;
    readonly message: string;
  }>,
): Named => {
  const body = { operation: "example", status, message: "Explanation" };
  return {
    tag,
    status,
    is: (u) => pick(PlatformError).is(u),
    verify: (copy) =>
      RuntimeMarker.verify({
        original: pick(PlatformError),
        copy: pick(copy),
        typeId: `~@confect/platform/PlatformError/${tag}`,
        fields: { ...body, code },
        wire: { _tag: tag, ...body, code },
      }),
  };
};

/**
 * Every Convex error code that `PlatformError` names.
 */
export const codes = [
  "TeamNotFound",
  "ProjectNotFound",
  "DeploymentNotFound",
  "AccessTokenInvalid",
  "MissingAccessToken",
  "UnexpectedAuthHeaderFormat",
  "NotAllowed",
  "OperationNotPermitted",
  "NotOAuthTeamToken",
  "ServiceAccountCannotManageTeam",
  "DeployKeyNotFound",
  "PreviewDeployKeyNotFound",
  "DeploymentAlreadyExists",
  "DeploymentReferenceAlreadyExists",
  "InvalidDeploymentReference",
  "InvalidProjectTag",
  "TooManyProjectTags",
  "InvalidProjectName",
  "InvalidSlug",
  "SlugAlreadyTaken",
  "InvalidDeploymentClass",
  "InvalidDeploymentName",
  "InvalidExpiresAt",
  "InvalidIsDefault",
  "IsDefaultRequired",
  "NotALocalDeployment",
  "InvalidAllowedOperations",
  "VanityDomainsDisabled",
  "CustomRolesNotEnabled",
  "AuditLogsDisabled",
  "InvalidCursor",
  "InvalidPaginationLimit",
  "EnvironmentVariableNameInvalid",
  "EnvironmentVariableNameTooLong",
  "EnvironmentVariableValueTooLarge",
  "EnvironmentVariableValueIsPlaceholder",
  "EnvVarNameForbidden",
  "EnvVarLimitMet",
  "EnvVarTotalSizeLimitMet",
  "RequiredEnvironmentVariable",
  "InvalidEnvironmentVariable",
  "AuthConfigMissingEnvironmentVariable",
  "MalformedAccessToken",
  "BadDeployKey",
  "InvalidHeaderFailure",
  "HeaderParseFailure",
  "LegacyAdminKeyDisabled",
  "LegacyAdminKeyObsolete",
  "UsageLimitNotFound",
  "InvalidId",
  "DuplicateUsageLimit",
  "InvalidUsageLimit",
  "UsageLimitWarningNotSupported",
  "UsageLimitBelowCurrentUsage",
  "AuditLogsTooOld",
  "LimitOutOfRange",
  "PauseDeploymentFailed",
  "UnpauseDeploymentFailed",
  "LogStreamingNotEnabled",
  "StreamingExportNotEnabled",
  "CustomAuditLogsInLogStreamsNotEnabled",
  "LogStreamAlreadyExists",
  "LogSinkQuotaExceeded",
  "InvalidLogStreamId",
  "LogStreamDoesntExist",
  "UnsupportedLogStreamType",
  "LogStreamTypeMismatch",
  "NoSecretToRotate",
  "InvalidWebhookUrl",
  "InvalidAxiomIngestUrl",
  "InvalidSentryDsn",
  "InvalidPostHogHost",
  "FieldFiltersUnsupported",
  "S3ExportDestinationChanged",
  "InvalidS3Bucket",
  "InvalidS3Region",
  "InvalidS3Prefix",
  "InvalidDataSyncCursor",
  "InvalidDataSyncSelection",
  "DataSyncCursorExpired",
  "DataSyncNotFound",
] as const;

export type Code = (typeof codes)[number];

/**
 * The error that names each code, and the status Convex sends with it.
 */
export const named: Readonly<Record<Code, Named>> = {
  TeamNotFound: coded(
    "TeamNotFound",
    "TeamNotFound",
    404,
    (module) => module.TeamNotFound,
  ),
  ProjectNotFound: coded(
    "ProjectNotFound",
    "ProjectNotFound",
    404,
    (module) => module.ProjectNotFound,
  ),
  DeploymentNotFound: coded(
    "DeploymentNotFound",
    "DeploymentNotFound",
    404,
    (module) => module.DeploymentNotFound,
  ),
  AccessTokenInvalid: coded(
    "AccessTokenInvalid",
    "AccessTokenInvalid",
    401,
    (module) => module.AccessTokenInvalid,
  ),
  MissingAccessToken: coded(
    "MissingAccessToken",
    "MissingAccessToken",
    401,
    (module) => module.MissingAccessToken,
  ),
  UnexpectedAuthHeaderFormat: coded(
    "UnexpectedAuthHeaderFormat",
    "UnexpectedAuthHeaderFormat",
    400,
    (module) => module.UnexpectedAuthHeaderFormat,
  ),
  NotAllowed: coded(
    "NotAllowed",
    "NotAllowed",
    403,
    (module) => module.NotAllowed,
  ),
  OperationNotPermitted: coded(
    "OperationNotPermitted",
    "OperationNotPermitted",
    403,
    (module) => module.OperationNotPermitted,
  ),
  NotOAuthTeamToken: coded(
    "NotOAuthTeamToken",
    "NotOAuthTeamToken",
    403,
    (module) => module.NotOAuthTeamToken,
  ),
  ServiceAccountCannotManageTeam: coded(
    "ServiceAccountCannotManageTeam",
    "ServiceAccountCannotManageTeam",
    403,
    (module) => module.ServiceAccountCannotManageTeam,
  ),
  DeployKeyNotFound: coded(
    "DeployKeyNotFound",
    "DeployKeyNotFound",
    404,
    (module) => module.DeployKeyNotFound,
  ),
  PreviewDeployKeyNotFound: coded(
    "PreviewDeployKeyNotFound",
    "PreviewDeployKeyNotFound",
    404,
    (module) => module.PreviewDeployKeyNotFound,
  ),
  DeploymentAlreadyExists: coded(
    "DeploymentAlreadyExists",
    "DeploymentAlreadyExists",
    400,
    (module) => module.DeploymentAlreadyExists,
  ),
  DeploymentReferenceAlreadyExists: coded(
    "DeploymentReferenceAlreadyExists",
    "DeploymentReferenceAlreadyExists",
    400,
    (module) => module.DeploymentReferenceAlreadyExists,
  ),
  InvalidDeploymentReference: coded(
    "InvalidDeploymentReference",
    "InvalidDeploymentReference",
    400,
    (module) => module.InvalidDeploymentReference,
  ),
  InvalidProjectTag: coded(
    "InvalidProjectTag",
    "InvalidProjectTag",
    400,
    (module) => module.InvalidProjectTag,
  ),
  TooManyProjectTags: coded(
    "TooManyProjectTags",
    "TooManyProjectTags",
    400,
    (module) => module.TooManyProjectTags,
  ),
  InvalidProjectName: coded(
    "InvalidProjectName",
    "InvalidProjectName",
    400,
    (module) => module.InvalidProjectName,
  ),
  InvalidSlug: coded(
    "InvalidSlug",
    "InvalidSlug",
    400,
    (module) => module.InvalidSlug,
  ),
  SlugAlreadyTaken: coded(
    "SlugAlreadyTaken",
    "SlugAlreadyTaken",
    400,
    (module) => module.SlugAlreadyTaken,
  ),
  InvalidDeploymentClass: coded(
    "InvalidDeploymentClass",
    "InvalidDeploymentClass",
    400,
    (module) => module.InvalidDeploymentClass,
  ),
  InvalidDeploymentName: coded(
    "InvalidDeploymentName",
    "InvalidDeploymentName",
    400,
    (module) => module.InvalidDeploymentName,
  ),
  InvalidExpiresAt: coded(
    "InvalidExpiresAt",
    "InvalidExpiresAt",
    400,
    (module) => module.InvalidExpiresAt,
  ),
  InvalidIsDefault: coded(
    "InvalidIsDefault",
    "InvalidIsDefault",
    400,
    (module) => module.InvalidIsDefault,
  ),
  IsDefaultRequired: coded(
    "IsDefaultRequired",
    "IsDefaultRequired",
    400,
    (module) => module.IsDefaultRequired,
  ),
  NotALocalDeployment: coded(
    "NotALocalDeployment",
    "NotALocalDeployment",
    400,
    (module) => module.NotALocalDeployment,
  ),
  InvalidAllowedOperations: coded(
    "InvalidAllowedOperations",
    "InvalidAllowedOperations",
    400,
    (module) => module.InvalidAllowedOperations,
  ),
  VanityDomainsDisabled: coded(
    "VanityDomainsDisabled",
    "VanityDomainsDisabled",
    403,
    (module) => module.VanityDomainsDisabled,
  ),
  CustomRolesNotEnabled: coded(
    "CustomRolesNotEnabled",
    "CustomRolesNotEnabled",
    403,
    (module) => module.CustomRolesNotEnabled,
  ),
  AuditLogsDisabled: coded(
    "AuditLogsDisabled",
    "AuditLogsDisabled",
    403,
    (module) => module.AuditLogsDisabled,
  ),
  InvalidCursor: coded(
    "InvalidCursor",
    "InvalidCursor",
    400,
    (module) => module.InvalidCursor,
  ),
  InvalidPaginationLimit: coded(
    "InvalidPaginationLimit",
    "InvalidPaginationLimit",
    400,
    (module) => module.InvalidPaginationLimit,
  ),
  EnvironmentVariableNameInvalid: coded(
    "EnvironmentVariableNameInvalid",
    "EnvironmentVariableNameInvalid",
    400,
    (module) => module.EnvironmentVariableNameInvalid,
  ),
  EnvironmentVariableNameTooLong: coded(
    "EnvironmentVariableNameTooLong",
    "EnvironmentVariableNameTooLong",
    400,
    (module) => module.EnvironmentVariableNameTooLong,
  ),
  EnvironmentVariableValueTooLarge: coded(
    "EnvironmentVariableValueTooLarge",
    "EnvironmentVariableValueTooLarge",
    400,
    (module) => module.EnvironmentVariableValueTooLarge,
  ),
  EnvironmentVariableValueIsPlaceholder: coded(
    "EnvironmentVariableValueIsPlaceholder",
    "EnvironmentVariableValueIsPlaceholder",
    400,
    (module) => module.EnvironmentVariableValueIsPlaceholder,
  ),
  EnvVarNameForbidden: coded(
    "EnvVarNameForbidden",
    "EnvVarNameForbidden",
    400,
    (module) => module.EnvVarNameForbidden,
  ),
  EnvVarLimitMet: coded(
    "EnvVarLimitMet",
    "EnvVarLimitMet",
    400,
    (module) => module.EnvVarLimitMet,
  ),
  EnvVarTotalSizeLimitMet: coded(
    "EnvVarTotalSizeLimitMet",
    "EnvVarTotalSizeLimitMet",
    400,
    (module) => module.EnvVarTotalSizeLimitMet,
  ),
  RequiredEnvironmentVariable: coded(
    "RequiredEnvironmentVariable",
    "RequiredEnvironmentVariable",
    400,
    (module) => module.RequiredEnvironmentVariable,
  ),
  InvalidEnvironmentVariable: coded(
    "InvalidEnvironmentVariable",
    "InvalidEnvironmentVariable",
    400,
    (module) => module.InvalidEnvironmentVariable,
  ),
  AuthConfigMissingEnvironmentVariable: coded(
    "AuthConfigMissingEnvironmentVariable",
    "AuthConfigMissingEnvironmentVariable",
    400,
    (module) => module.AuthConfigMissingEnvironmentVariable,
  ),
  MalformedAccessToken: coded(
    "MalformedAccessToken",
    "MalformedAccessToken",
    401,
    (module) => module.MalformedAccessToken,
  ),
  BadDeployKey: coded(
    "BadDeployKey",
    "BadDeployKey",
    403,
    (module) => module.BadDeployKey,
  ),
  InvalidHeaderFailure: coded(
    "InvalidHeaderFailure",
    "InvalidHeaderFailure",
    400,
    (module) => module.InvalidHeaderFailure,
  ),
  HeaderParseFailure: coded(
    "HeaderParseFailure",
    "HeaderParseFailure",
    400,
    (module) => module.HeaderParseFailure,
  ),
  LegacyAdminKeyDisabled: coded(
    "LegacyAdminKeyDisabled",
    "LegacyAdminKeyDisabled",
    401,
    (module) => module.LegacyAdminKeyDisabled,
  ),
  LegacyAdminKeyObsolete: coded(
    "LegacyAdminKeyObsolete",
    "LegacyAdminKeyObsolete",
    401,
    (module) => module.LegacyAdminKeyObsolete,
  ),
  UsageLimitNotFound: coded(
    "UsageLimitNotFound",
    "UsageLimitNotFound",
    404,
    (module) => module.UsageLimitNotFound,
  ),
  InvalidId: coded(
    "InvalidId",
    "InvalidUsageLimitId",
    400,
    (module) => module.InvalidUsageLimitId,
  ),
  DuplicateUsageLimit: coded(
    "DuplicateUsageLimit",
    "DuplicateUsageLimit",
    400,
    (module) => module.DuplicateUsageLimit,
  ),
  InvalidUsageLimit: coded(
    "InvalidUsageLimit",
    "InvalidUsageLimit",
    400,
    (module) => module.InvalidUsageLimit,
  ),
  UsageLimitWarningNotSupported: coded(
    "UsageLimitWarningNotSupported",
    "UsageLimitWarningNotSupported",
    400,
    (module) => module.UsageLimitWarningNotSupported,
  ),
  UsageLimitBelowCurrentUsage: coded(
    "UsageLimitBelowCurrentUsage",
    "UsageLimitBelowCurrentUsage",
    400,
    (module) => module.UsageLimitBelowCurrentUsage,
  ),
  AuditLogsTooOld: coded(
    "AuditLogsTooOld",
    "AuditLogsTooOld",
    403,
    (module) => module.AuditLogsTooOld,
  ),
  LimitOutOfRange: coded(
    "LimitOutOfRange",
    "LimitOutOfRange",
    400,
    (module) => module.LimitOutOfRange,
  ),
  PauseDeploymentFailed: coded(
    "PauseDeploymentFailed",
    "PauseDeploymentFailed",
    400,
    (module) => module.PauseDeploymentFailed,
  ),
  UnpauseDeploymentFailed: coded(
    "UnpauseDeploymentFailed",
    "UnpauseDeploymentFailed",
    400,
    (module) => module.UnpauseDeploymentFailed,
  ),
  LogStreamingNotEnabled: coded(
    "LogStreamingNotEnabled",
    "LogStreamingNotEnabled",
    403,
    (module) => module.LogStreamingNotEnabled,
  ),
  StreamingExportNotEnabled: coded(
    "StreamingExportNotEnabled",
    "StreamingExportNotEnabled",
    403,
    (module) => module.StreamingExportNotEnabled,
  ),
  CustomAuditLogsInLogStreamsNotEnabled: coded(
    "CustomAuditLogsInLogStreamsNotEnabled",
    "CustomAuditLogsInLogStreamsNotEnabled",
    403,
    (module) => module.CustomAuditLogsInLogStreamsNotEnabled,
  ),
  LogStreamAlreadyExists: coded(
    "LogStreamAlreadyExists",
    "LogStreamAlreadyExists",
    409,
    (module) => module.LogStreamAlreadyExists,
  ),
  LogSinkQuotaExceeded: coded(
    "LogSinkQuotaExceeded",
    "LogSinkQuotaExceeded",
    400,
    (module) => module.LogSinkQuotaExceeded,
  ),
  InvalidLogStreamId: coded(
    "InvalidLogStreamId",
    "InvalidLogStreamId",
    400,
    (module) => module.InvalidLogStreamId,
  ),
  LogStreamDoesntExist: coded(
    "LogStreamDoesntExist",
    "LogStreamDoesntExist",
    404,
    (module) => module.LogStreamDoesntExist,
  ),
  UnsupportedLogStreamType: coded(
    "UnsupportedLogStreamType",
    "UnsupportedLogStreamType",
    400,
    (module) => module.UnsupportedLogStreamType,
  ),
  LogStreamTypeMismatch: coded(
    "LogStreamTypeMismatch",
    "LogStreamTypeMismatch",
    400,
    (module) => module.LogStreamTypeMismatch,
  ),
  NoSecretToRotate: coded(
    "NoSecretToRotate",
    "NoSecretToRotate",
    400,
    (module) => module.NoSecretToRotate,
  ),
  InvalidWebhookUrl: coded(
    "InvalidWebhookUrl",
    "InvalidWebhookUrl",
    400,
    (module) => module.InvalidWebhookUrl,
  ),
  InvalidAxiomIngestUrl: coded(
    "InvalidAxiomIngestUrl",
    "InvalidAxiomIngestUrl",
    400,
    (module) => module.InvalidAxiomIngestUrl,
  ),
  InvalidSentryDsn: coded(
    "InvalidSentryDsn",
    "InvalidSentryDsn",
    400,
    (module) => module.InvalidSentryDsn,
  ),
  InvalidPostHogHost: coded(
    "InvalidPostHogHost",
    "InvalidPostHogHost",
    400,
    (module) => module.InvalidPostHogHost,
  ),
  FieldFiltersUnsupported: coded(
    "FieldFiltersUnsupported",
    "FieldFiltersUnsupported",
    400,
    (module) => module.FieldFiltersUnsupported,
  ),
  S3ExportDestinationChanged: coded(
    "S3ExportDestinationChanged",
    "S3ExportDestinationChanged",
    400,
    (module) => module.S3ExportDestinationChanged,
  ),
  InvalidS3Bucket: coded(
    "InvalidS3Bucket",
    "InvalidS3Bucket",
    400,
    (module) => module.InvalidS3Bucket,
  ),
  InvalidS3Region: coded(
    "InvalidS3Region",
    "InvalidS3Region",
    400,
    (module) => module.InvalidS3Region,
  ),
  InvalidS3Prefix: coded(
    "InvalidS3Prefix",
    "InvalidS3Prefix",
    400,
    (module) => module.InvalidS3Prefix,
  ),
  InvalidDataSyncCursor: coded(
    "InvalidDataSyncCursor",
    "InvalidDataSyncCursor",
    400,
    (module) => module.InvalidDataSyncCursor,
  ),
  InvalidDataSyncSelection: coded(
    "InvalidDataSyncSelection",
    "InvalidDataSyncSelection",
    400,
    (module) => module.InvalidDataSyncSelection,
  ),
  DataSyncCursorExpired: coded(
    "DataSyncCursorExpired",
    "DataSyncCursorExpired",
    400,
    (module) => module.DataSyncCursorExpired,
  ),
  DataSyncNotFound: coded(
    "DataSyncNotFound",
    "DataSyncNotFound",
    404,
    (module) => module.DataSyncNotFound,
  ),
};

/**
 * The tag of the status-named error that carries a code its operation does not
 * name.
 */
export const statusTag = (status: number) =>
  status === 400
    ? "BadRequest"
    : status === 401
      ? "Unauthorized"
      : status === 403
        ? "Forbidden"
        : status === 404
          ? "NotFound"
          : status === 409
            ? "Conflict"
            : "HttpError";
