import * as Array from "effect/Array";

export const execArgv = Array.filter(process.execArgv, (arg, index) =>
  arg === "--import"
    ? process.execArgv[index + 1] !== "./scripts/etest.ts"
    : arg !== "./scripts/etest.ts",
);
