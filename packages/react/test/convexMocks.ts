import { mock } from "node:test";
import * as ConvexReact from "convex/react";

export const mockConvexReact = <
  Hooks extends Pick<typeof ConvexReact, "useQueries">,
>(
  hooks: Hooks,
) => mock.module("convex/react", { exports: { ...ConvexReact, ...hooks } });

export const mockConvexVersion = (version: string) =>
  mock.module("convex", { exports: { version } });
