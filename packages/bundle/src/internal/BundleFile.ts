import type * as Source from "@confect/compiler/Source";
import * as Schema from "effect/Schema";

/**
 * @internal
 */
export const ModulePath = Schema.String.pipe(
  Schema.brand("@confect/bundle/ModulePath"),
);

/**
 * @internal
 */
export type ModulePath = typeof ModulePath.Type;

/**
 * @internal
 */
export const SourceMapText = Schema.String.pipe(
  Schema.brand("@confect/bundle/SourceMapText"),
);

/**
 * @internal
 */
export interface BundleFile {
  readonly path: ModulePath;
  readonly source: Source.SourceText;
  readonly sourceMap: typeof SourceMapText.Type;
}
