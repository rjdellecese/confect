import { expect, expectTypeOf, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as HttpClientResponse from "effect/http/HttpClientResponse";
import { vi } from "vitest";
import * as DeploymentApi from "../src/internal/_generated/DeploymentApi.js";
import * as ManagementApi from "../src/internal/_generated/ManagementApi.js";
import * as FetchStub from "./FetchStub";

it.effect(
  "keeps response modes and repeated query parameters in the generated clients",
  () =>
    Effect.gen(function* () {
      const projects = { items: [], pagination: { hasMore: false } };
      const fetch = vi
        .fn<FetchStub.Fetch>()
        .mockResolvedValueOnce(Response.json(projects))
        .mockResolvedValueOnce(Response.json({ kind: "selfHosted" }))
        .mockResolvedValueOnce(new Response(null, { status: 403 }));
      const httpClient = yield* FetchStub.make(fetch);
      const atOrigin = HttpClient.mapRequest(
        HttpClientRequest.prependUrl("https://example.test"),
      );
      const management = ManagementApi.make(httpClient, {
        transformClient: (client) => client.pipe(atOrigin, Effect.succeed),
      });
      const deployment = httpClient.pipe(atOrigin, DeploymentApi.make);
      const page = yield* management.listProjects(7, {
        params: { tag: ["one", "two"] },
        config: { includeResponse: true },
      });
      expectTypeOf(page).toEqualTypeOf<
        [
          ManagementApi.PlatformPaginatedProjectsResponse,
          HttpClientResponse.HttpClientResponse,
        ]
      >();
      expect(page[0]).toEqual(projects);
      expect(page[1].status).toBe(200);
      expect(
        new URL(fetch.mock.calls[0][0].url).searchParams.getAll("tag"),
      ).toEqual(["one", "two"]);
      const info = yield* deployment.getDeploymentInfo({
        config: { includeResponse: false },
      });
      expectTypeOf(info).toEqualTypeOf<DeploymentApi.DeploymentInfoResponse>();
      expect(info).toEqual({ kind: "selfHosted" });
      const failure = yield* Effect.flip(
        management.createTeam({
          payload: { name: "test", defaultRegion: "aws-us-east-1" },
        }),
      );
      expect(failure).toMatchObject({ _tag: "403", response: { status: 403 } });
    }),
);
