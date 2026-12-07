import * as Context from "effect/Context";

export class Punctuation extends Context.Service<Punctuation, string>()(
  "confect-local-backend-fixtures/confect/Punctuation",
) {}
