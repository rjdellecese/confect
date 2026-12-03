import { FunctionSpec, GroupSpec, Refs, Spec } from "@confect/core";
import * as Schema from "effect/Schema";

export class NotFound extends Schema.TaggedError<
  NotFound,
  { readonly brand: unique symbol }
>()("NotFound", {
  id: Schema.String,
}) {}

const clients = GroupSpec.make()
  .addFunction(
    FunctionSpec.publicQuery({
      name: "list",
      returns: () => Schema.Struct({}),
    }),
  )
  .addFunction(
    FunctionSpec.publicQuery({
      name: "get",
      args: () => ({ id: Schema.String }),
      returns: () => Schema.Struct({}),
    }),
  )
  .addFunction(
    FunctionSpec.publicMutation({
      name: "cleanup",
      returns: () => Schema.Struct({}),
    }),
  )
  .addFunction(
    FunctionSpec.publicMutation({
      name: "insert",
      args: () => ({ text: Schema.String }),
      returns: () => Schema.Struct({}),
    }),
  )
  .addFunction(
    FunctionSpec.publicAction({
      name: "getNumber",
      returns: () => Schema.Struct({}),
    }),
  )
  .addFunction(
    FunctionSpec.publicAction({
      name: "send",
      args: () => ({ to: Schema.String }),
      returns: () => Schema.Struct({}),
    }),
  )
  .addFunction(
    FunctionSpec.publicQuery({
      name: "getOrFail",
      args: () => ({ id: Schema.String }),
      returns: () => Schema.Struct({ text: Schema.String }),
      error: () => NotFound,
    }),
  )
  .addFunction(
    FunctionSpec.publicMutation({
      name: "deleteOrFail",
      args: () => ({ id: Schema.String }),
      returns: () => Schema.Null,
      error: () => NotFound,
    }),
  )
  .addFunction(
    FunctionSpec.publicAction({
      name: "runOrFail",
      args: () => ({ id: Schema.String }),
      returns: () => Schema.Null,
      error: () => NotFound,
    }),
  );

const spec = {
  [Spec.TypeId]: { clients: GroupSpec.withName("clients", clients) },
} satisfies Spec.AnyWithProps;

export const refs: Refs.FromSpec<typeof spec> = Refs.make(spec);
