import { defineConfig } from "tsdown";
import { createConfig } from "../../tsdown.shared";

export default defineConfig([
  {
    ...createConfig({
      platform: "node",
      entry: ["src/**/*.ts"],
      outDir: "dist",
    }),
    fixedExtension: false,
  },
]);
