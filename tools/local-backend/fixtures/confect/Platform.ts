import * as Context from "effect/Context";

export class Platform extends Context.Service<Platform, string>()(
  "confect-local-backend-fixtures/confect/Platform",
) {}
