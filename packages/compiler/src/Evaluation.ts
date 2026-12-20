/**
 * Inspects trusted table and group declarations in a fresh worker on the
 * calling runtime. Worker messages are private to the compiler.
 */
export {
  Declaration,
  type Evaluation,
  ImportError,
  inspect,
  type InspectionError,
  InvalidExportError,
  InvalidRequestError,
  InvalidResponseError,
  WorkerExitError,
} from "./internal/Evaluation";
