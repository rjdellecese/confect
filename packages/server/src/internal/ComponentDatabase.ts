import type { GenericId } from "@confect/core/GenericId";
import type {
  BaseTableWriter,
  DocumentByName,
  GenericDatabaseReader,
  GenericDataModel,
  TableNamesInDataModel,
} from "convex/server";
import type * as DatabaseSchema from "../DatabaseSchema";
import type * as DataModel from "../DataModel";

type Model<S extends DatabaseSchema.AnyWithProps> = DataModel.ToConvexDataModel<
  DataModel.FromDatabaseSchema<S>
>;

type Id<S extends DatabaseSchema.AnyWithProps, Name extends string> = GenericId<
  Name,
  DatabaseSchema.Owner<S>
>;

export interface Reader<S extends DatabaseSchema.AnyWithProps> extends Omit<
  GenericDatabaseReader<Model<S>>,
  "get" | "normalizeId"
> {
  get<Name extends TableNamesInDataModel<Model<S>>>(
    table: Name,
    id: Id<S, NoInfer<Name>>,
  ): Promise<DocumentByName<Model<S>, Name> | null>;
  get<Name extends TableNamesInDataModel<Model<S>>>(
    id: Id<S, Name>,
  ): Promise<DocumentByName<Model<S>, Name> | null>;
  normalizeId<Name extends TableNamesInDataModel<Model<S>>>(
    table: Name,
    id: string,
  ): Id<S, Name> | null;
}

type Changes<
  M extends GenericDataModel,
  Name extends TableNamesInDataModel<M>,
  Operation extends "delete" | "patch" | "replace",
> =
  Parameters<BaseTableWriter<M, Name>[Operation]> extends [
    unknown,
    ...infer Rest,
  ]
    ? Rest
    : never;

type Update<
  S extends DatabaseSchema.AnyWithProps,
  Operation extends "delete" | "patch" | "replace",
> = {
  <Name extends TableNamesInDataModel<Model<S>>>(
    table: Name,
    id: Id<S, NoInfer<Name>>,
    ...changes: Changes<Model<S>, NoInfer<Name>, Operation>
  ): Promise<void>;
  <Name extends TableNamesInDataModel<Model<S>>>(
    id: Id<S, Name>,
    ...changes: Changes<Model<S>, NoInfer<Name>, Operation>
  ): Promise<void>;
};

export interface Writer<
  S extends DatabaseSchema.AnyWithProps,
> extends Reader<S> {
  insert<Name extends TableNamesInDataModel<Model<S>>>(
    table: Name,
    value: Parameters<BaseTableWriter<Model<S>, NoInfer<Name>>["insert"]>[0],
  ): Promise<Id<S, Name>>;
  patch: Update<S, "patch">;
  replace: Update<S, "replace">;
  delete: Update<S, "delete">;
}
