import { fileURLToPath } from "node:url";
import * as String from "effect/String";
import type { Plugin } from "vite";

export const aliases: Plugin = {
  name: "confect-cli-test-dependencies",
  enforce: "pre",
  transform(code, id) {
    if (/\/packages\/cli\/src\/(Bundler|Watcher)\.ts$/.test(id)) {
      return String.replace(
        code,
        /from ["']esbuild["']/,
        'from "../test/EsbuildSpy"',
      );
    }
    if (String.endsWith(id, "/packages/cli/src/Evaluation.ts")) {
      return String.replace(
        code,
        /from ["']node:child_process["']/,
        'from "../test/ChildProcessSpy"',
      );
    }
  },
  resolveId(source, importer) {
    if (
      importer === undefined ||
      !String.includes(importer, "/packages/cli/src/")
    ) {
      return;
    }
    switch (source) {
      case "./Bundler":
      case "../Bundler":
        return fileURLToPath(new URL("./BundlerSpy.ts", import.meta.url));
      case "../Evaluation":
        return fileURLToPath(
          new URL("./integration/InProcessEvaluation.ts", import.meta.url),
        );
    }
  },
};
