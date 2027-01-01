import * as Convex from "convex/server";
import * as Effect from "effect/Effect";
import { Spy } from "effect/testing";

export const queryGeneric = Spy.make(Convex.queryGeneric);
export const internalQueryGeneric = Spy.make(Convex.internalQueryGeneric);
export const mutationGeneric = Spy.make(Convex.mutationGeneric);
export const internalMutationGeneric = Spy.make(Convex.internalMutationGeneric);
export const actionGeneric = Spy.make(Convex.actionGeneric);
export const internalActionGeneric = Spy.make(Convex.internalActionGeneric);

type Gateway = Pick<typeof Convex, "getServiceToken" | "getServiceUrl">;

export const mockGateway = ({
  getServiceToken = () => Promise.resolve("test-token"),
  getServiceUrl = () => Promise.resolve("https://ai-gateway.convex.dev"),
}: Partial<Gateway> = {}) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      gateway = {
        getServiceToken: Spy.make(getServiceToken),
        getServiceUrl: Spy.make(getServiceUrl),
      };
      return gateway;
    }),
    () =>
      Effect.sync(() => {
        gateway = Convex;
      }),
  );

let gateway: Gateway = Convex;

export const getServiceToken: Gateway["getServiceToken"] = (service) =>
  gateway.getServiceToken(service);
export const getServiceUrl: Gateway["getServiceUrl"] = (service) =>
  gateway.getServiceUrl(service);
