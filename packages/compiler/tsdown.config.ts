import * as Tsdown from "tsdown";
import * as SharedTsdown from "../../tsdown.shared";

export default Tsdown.defineConfig([
  {
    ...SharedTsdown.createConfig({
      platform: "node",
      entry: ["src/**/*.ts"],
      outDir: "dist",
    }),
    fixedExtension: false,
  },
]);
