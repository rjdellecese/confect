import * as Context from "effect/Context";

export class Greeting extends Context.Service<Greeting, string>()(
  "confect-local-backend-fixtures/confect/Greeting",
) {}
