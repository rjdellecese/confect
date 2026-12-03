export { providers, Providers } from "./Providers.js";
export {
  Project,
  type ProjectProps,
  type ProjectAttributes,
  ProjectTeamChange,
  AmbiguousProject,
} from "./Project.js";
export {
  Deployment,
  type DeploymentProps,
  type DeploymentAttributes,
  DeploymentIdentityChange,
  UnsupportedLocalDeployment,
  AmbiguousDeployment,
} from "./Deployment.js";
export {
  DeployKey,
  type DeployKeyAction,
  type DeployKeyProps,
  type DeployKeyAttributes,
  DeployKeyRecoveryRequired,
  DeployKeyChangeRequiresNewResource,
  EmptyAllowedActions,
} from "./DeployKey.js";
export {
  Code,
  type CodeProps,
  type CodeAttributes,
  type PrepareCommand,
  CommandFailure,
} from "./Code.js";
export {
  EnvironmentVariable,
  type EnvironmentVariableProps,
  type EnvironmentVariableAttributes,
  EnvironmentVariableNameChange,
} from "./EnvironmentVariable.js";
export {
  BorrowedEnvironmentVariables,
  type BorrowedEnvironmentVariablesProps,
  type BorrowedEnvironmentVariablesAttributes,
  ConflictingEnvironmentNames,
  ReservedEnvironmentVariableName,
  UnresolvedEnvironmentVariableNames,
  UnreadableEnvironmentVariable,
  BorrowedNameAdded,
  MissingOriginalValue,
  UnavailableValue,
  EnvironmentTargetChange,
} from "./BorrowedEnvironmentVariables.js";
export {
  AdoptionRequired,
  InvalidTarget,
  RecoveryUnavailable,
} from "./Errors.js";
export {
  ConvexClient,
  type ConvexClientError,
  ConvexApiError,
  ConvexConflict,
  ConvexNotFound,
} from "./ConvexClient.js";
