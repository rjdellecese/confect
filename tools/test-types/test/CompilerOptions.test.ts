import { expectTypeOf } from "expect-type";
import type * as CompilerOptions from "confect-test-types/CompilerOptions";

expectTypeOf<CompilerOptions.AllowsExplicitUndefined>().toEqualTypeOf<false>();
