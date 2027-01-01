import * as Array from "effect/Array";
import * as Record from "effect/Record";
import * as Option from "effect/Option";
import * as PlatformError from "../PlatformError.js";

/**
 * The error that names each of Convex's codes, by the code. Convex documents no
 * codes, so each entry comes from Convex's source or from a response of the
 * live API, which the error's documentation cites.
 */
const errors = {
  TeamNotFound: PlatformError.TeamNotFound,
  ProjectNotFound: PlatformError.ProjectNotFound,
  DeploymentNotFound: PlatformError.DeploymentNotFound,
  AccessTokenInvalid: PlatformError.AccessTokenInvalid,
  MissingAccessToken: PlatformError.MissingAccessToken,
  UnexpectedAuthHeaderFormat: PlatformError.UnexpectedAuthHeaderFormat,
  NotAllowed: PlatformError.NotAllowed,
  OperationNotPermitted: PlatformError.OperationNotPermitted,
  NotOAuthTeamToken: PlatformError.NotOAuthTeamToken,
  ServiceAccountCannotManageTeam: PlatformError.ServiceAccountCannotManageTeam,
  DeployKeyNotFound: PlatformError.DeployKeyNotFound,
  PreviewDeployKeyNotFound: PlatformError.PreviewDeployKeyNotFound,
  DeploymentAlreadyExists: PlatformError.DeploymentAlreadyExists,
  DeploymentReferenceAlreadyExists:
    PlatformError.DeploymentReferenceAlreadyExists,
  InvalidDeploymentReference: PlatformError.InvalidDeploymentReference,
  InvalidProjectTag: PlatformError.InvalidProjectTag,
  TooManyProjectTags: PlatformError.TooManyProjectTags,
  InvalidProjectName: PlatformError.InvalidProjectName,
  InvalidSlug: PlatformError.InvalidSlug,
  SlugAlreadyTaken: PlatformError.SlugAlreadyTaken,
  InvalidDeploymentClass: PlatformError.InvalidDeploymentClass,
  InvalidDeploymentName: PlatformError.InvalidDeploymentName,
  InvalidExpiresAt: PlatformError.InvalidExpiresAt,
  InvalidIsDefault: PlatformError.InvalidIsDefault,
  IsDefaultRequired: PlatformError.IsDefaultRequired,
  NotALocalDeployment: PlatformError.NotALocalDeployment,
  InvalidAllowedOperations: PlatformError.InvalidAllowedOperations,
  VanityDomainsDisabled: PlatformError.VanityDomainsDisabled,
  CustomRolesNotEnabled: PlatformError.CustomRolesNotEnabled,
  AuditLogsDisabled: PlatformError.AuditLogsDisabled,
  InvalidCursor: PlatformError.InvalidCursor,
  InvalidPaginationLimit: PlatformError.InvalidPaginationLimit,
  EnvironmentVariableNameInvalid: PlatformError.EnvironmentVariableNameInvalid,
  EnvironmentVariableNameTooLong: PlatformError.EnvironmentVariableNameTooLong,
  EnvironmentVariableValueTooLarge:
    PlatformError.EnvironmentVariableValueTooLarge,
  EnvironmentVariableValueIsPlaceholder:
    PlatformError.EnvironmentVariableValueIsPlaceholder,
  EnvVarNameForbidden: PlatformError.EnvVarNameForbidden,
  EnvVarLimitMet: PlatformError.EnvVarLimitMet,
  EnvVarTotalSizeLimitMet: PlatformError.EnvVarTotalSizeLimitMet,
  RequiredEnvironmentVariable: PlatformError.RequiredEnvironmentVariable,
  InvalidEnvironmentVariable: PlatformError.InvalidEnvironmentVariable,
  AuthConfigMissingEnvironmentVariable:
    PlatformError.AuthConfigMissingEnvironmentVariable,
  MalformedAccessToken: PlatformError.MalformedAccessToken,
  BadDeployKey: PlatformError.BadDeployKey,
  InvalidHeaderFailure: PlatformError.InvalidHeaderFailure,
  HeaderParseFailure: PlatformError.HeaderParseFailure,
  LegacyAdminKeyDisabled: PlatformError.LegacyAdminKeyDisabled,
  LegacyAdminKeyObsolete: PlatformError.LegacyAdminKeyObsolete,
  UsageLimitNotFound: PlatformError.UsageLimitNotFound,
  InvalidId: PlatformError.InvalidUsageLimitId,
  DuplicateUsageLimit: PlatformError.DuplicateUsageLimit,
  InvalidUsageLimit: PlatformError.InvalidUsageLimit,
  UsageLimitWarningNotSupported: PlatformError.UsageLimitWarningNotSupported,
  UsageLimitBelowCurrentUsage: PlatformError.UsageLimitBelowCurrentUsage,
  AuditLogsTooOld: PlatformError.AuditLogsTooOld,
  LimitOutOfRange: PlatformError.LimitOutOfRange,
  PauseDeploymentFailed: PlatformError.PauseDeploymentFailed,
  UnpauseDeploymentFailed: PlatformError.UnpauseDeploymentFailed,
  LogStreamingNotEnabled: PlatformError.LogStreamingNotEnabled,
  StreamingExportNotEnabled: PlatformError.StreamingExportNotEnabled,
  CustomAuditLogsInLogStreamsNotEnabled:
    PlatformError.CustomAuditLogsInLogStreamsNotEnabled,
  LogStreamAlreadyExists: PlatformError.LogStreamAlreadyExists,
  LogSinkQuotaExceeded: PlatformError.LogSinkQuotaExceeded,
  InvalidLogStreamId: PlatformError.InvalidLogStreamId,
  LogStreamDoesntExist: PlatformError.LogStreamDoesntExist,
  UnsupportedLogStreamType: PlatformError.UnsupportedLogStreamType,
  LogStreamTypeMismatch: PlatformError.LogStreamTypeMismatch,
  NoSecretToRotate: PlatformError.NoSecretToRotate,
  InvalidWebhookUrl: PlatformError.InvalidWebhookUrl,
  InvalidAxiomIngestUrl: PlatformError.InvalidAxiomIngestUrl,
  InvalidSentryDsn: PlatformError.InvalidSentryDsn,
  InvalidPostHogHost: PlatformError.InvalidPostHogHost,
  FieldFiltersUnsupported: PlatformError.FieldFiltersUnsupported,
  S3ExportDestinationChanged: PlatformError.S3ExportDestinationChanged,
  InvalidS3Bucket: PlatformError.InvalidS3Bucket,
  InvalidS3Region: PlatformError.InvalidS3Region,
  InvalidS3Prefix: PlatformError.InvalidS3Prefix,
  InvalidDataSyncCursor: PlatformError.InvalidDataSyncCursor,
  InvalidDataSyncSelection: PlatformError.InvalidDataSyncSelection,
  DataSyncCursorExpired: PlatformError.DataSyncCursorExpired,
  DataSyncNotFound: PlatformError.DataSyncNotFound,
};

/**
 * A Convex error code that has its own error.
 *
 * @internal
 */
export type ErrorCode = keyof typeof errors;

/**
 * @internal
 */
export const isKnown = (code: string): code is ErrorCode =>
  Record.has<string, unknown>(errors, code);

/**
 * The error that names `ErrorCode_`.
 *
 * @internal
 */
export type NamedError<ErrorCode_ extends ErrorCode> = InstanceType<
  (typeof errors)[ErrorCode_]
>;

/**
 * The codes that the errors in `E` name.
 *
 * @internal
 */
export type Named<E> = E extends {
  readonly code: infer ErrorCode_ extends ErrorCode;
}
  ? ErrorCode_
  : never;

/**
 * How each error is built from the fields of the response that carried its
 * code.
 */
type Constructors = {
  readonly [ErrorCode_ in ErrorCode]: {
    readonly make: (fields: {
      readonly operation: string;
      readonly status: number;
      readonly code: ErrorCode_;
      readonly message: string;
    }) => NamedError<ErrorCode_>;
  };
};

// The annotation also checks that every entry of `errors` has its key as its
// `code`.
const constructors: Constructors = errors;

/**
 * Replaces a failure that carries one of `errorCodes` with the error that names
 * the code. A failure with another code, or with none, is returned as it is.
 *
 * @internal
 */
export const name = <ErrorCode_ extends ErrorCode>(
  failure: PlatformError.RequestFailure,
  errorCodes: ReadonlyArray<ErrorCode_>,
): PlatformError.RequestFailure | NamedError<ErrorCode_> => {
  if (
    !("code" in failure) ||
    failure.code === undefined ||
    failure.message === undefined
  ) {
    return failure;
  }
  const { code, message, operation, status } = failure;
  return Option.match(
    Array.findFirst(errorCodes, (errorCode) => errorCode === code),
    {
      onNone: () => failure,
      onSome: (errorCode) =>
        constructors[errorCode].make({
          operation,
          status,
          code: errorCode,
          message,
        }),
    },
  );
};
