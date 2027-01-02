import { registerHooks, stripTypeScriptTypes } from "node:module";
import * as String from "effect/String";

const source = (name: string) =>
  new URL("./src/", import.meta.resolve(`${name}/package.json`)).href;
const effect = source("effect-etest");
const sources = [
  effect,
  source("@effect/testing"),
  source("etest-node"),
  source("etest-node-shared"),
];
const dist = new URL("./dist/", import.meta.resolve("effect/package.json"))
  .href;

registerHooks({
  resolve(specifier, context, next) {
    if (String.startsWith(specifier, dist)) {
      return {
        shortCircuit: true,
        url: String.replace(
          String.replace(specifier, dist, effect),
          /\.js$/,
          ".ts",
        ),
      };
    }
    if (
      specifier === "@effect/platform-node/NodeTestWorker" ||
      specifier === "@effect/platform-node-shared/NodeTestWorker"
    ) {
      return {
        shortCircuit: true,
        url: import.meta.resolve(
          String.replace(specifier, "@effect/platform-", "etest-"),
        ),
      };
    }
    if (specifier === "effect" || String.startsWith(specifier, "effect/")) {
      return {
        shortCircuit: true,
        url: import.meta.resolve(
          String.replace(specifier, /^effect/, "effect-etest"),
        ),
      };
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (!String.endsWith(url, ".ts")) {
      return next(url, context);
    }
    for (const root of sources) {
      if (!String.startsWith(url, root)) {
        continue;
      }
      const loaded = next(url, { ...context, format: "module" });
      if (loaded.source === null || loaded.source === undefined) {
        return loaded;
      }
      const text =
        typeof loaded.source === "string"
          ? loaded.source
          : new TextDecoder().decode(loaded.source);
      return {
        shortCircuit: true,
        format: "module",
        source: stripTypeScriptTypes(text),
      };
    }
    return next(url, context);
  },
});
