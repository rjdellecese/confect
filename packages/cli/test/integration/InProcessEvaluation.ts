import { catchAsEvaluationError } from "@confect/cli/Evaluation";
import { validateImplFiles } from "@confect/cli/LeafModule";
import * as Codegen from "@confect/cli/confect/codegen";
import * as Effect from "effect/Effect";
import { flow } from "effect/Function";

export const generateSnapshot = Codegen.generateWithSnapshot.pipe(
  Effect.map(({ snapshot }) => snapshot),
  catchAsEvaluationError,
);
export const updateDeclarations = flow(
  Codegen.updateDeclarations,
  catchAsEvaluationError,
);
export const validate = flow(validateImplFiles, catchAsEvaluationError);
export const loadPreviousFunctionPaths = catchAsEvaluationError(
  Codegen.loadPreviousFunctionPaths,
);
