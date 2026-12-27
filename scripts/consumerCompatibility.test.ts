import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer, test } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { peerProblemsInBun } from "./fixtures/consumerProbe";
import {
  consumerDependencies,
  graphProblems,
  installProblems,
  packedManifestProblems,
  profiles,
  provenanceProblems,
} from "./consumerCompatibility";
import type { Candidate, InstalledPackage } from "./consumerCompatibility";
import uiManifest from "../packages/ui/package.json" with { type: "json" };

const effect = (version: string): InstalledPackage => ({
  path: "/app/effect",
  manifest: { name: "effect", version },
  resolutions: {},
});
const roots = { effect: "/app/effect" };
const peer = (name: string, range: string): InstalledPackage => ({
  path: `/app/${name}`,
  manifest: { name, version: "1.0.0", peerDependencies: { effect: range } },
  resolutions: roots,
});

test("requires local candidate provenance, not merely matching registry versions", () => {
  const candidate: Candidate = {
    manifest: { name: "@confect/core", version: "99.0.0" },
    tarball: "/artifacts/core.tgz",
    integrity: "sha512-candidate",
  };
  expect(
    provenanceProblems(
      candidate,
      { resolved: "file:../artifacts/core.tgz", integrity: "sha512-candidate" },
      "/artifacts/core.tgz",
      "npm",
    ),
  ).toEqual([]);
  expect(
    provenanceProblems(
      candidate,
      { resolved: "file:../artifacts/core.tgz" },
      "/artifacts/core.tgz",
      "pnpm",
    ),
  ).toEqual([]);
  expect(
    provenanceProblems(
      candidate,
      {
        resolved: "https://registry.npmjs.org/core.tgz",
        integrity: "sha512-candidate",
      },
      "/artifacts/core.tgz",
      "npm",
    ),
  ).not.toEqual([]);
  expect(
    provenanceProblems(
      candidate,
      { resolved: "file:/other/core.tgz", integrity: "sha512-candidate" },
      "/other/core.tgz",
      "pnpm",
    ),
  ).not.toEqual([]);
  expect(
    provenanceProblems(
      candidate,
      { resolved: "file:/artifacts/core.tgz", integrity: "sha512-old" },
      "/artifacts/core.tgz",
      "npm",
    ),
  ).not.toEqual([]);
  expect(
    provenanceProblems(candidate, undefined, undefined, "pnpm"),
  ).not.toEqual([]);
});

test("both advertised profiles include the whole backend and CLI graph", () => {
  expect(profiles.react.packages).toEqual([
    "core",
    "server",
    "compiler",
    "bundle",
    "deploy",
    "cli",
    "react",
  ]);
  expect(profiles.ui.packages).toEqual([
    "core",
    "server",
    "compiler",
    "bundle",
    "deploy",
    "cli",
    "js",
    "ui",
  ]);
  expect(consumerDependencies("ui", "baseline")).toMatchObject({
    effect: "4.2.0",
  });
});

test("the ui profile's fresh lane resolves Effect within the patches @confect/ui accepts", () => {
  expect(consumerDependencies("ui", "fresh").effect).toBe(
    uiManifest.peerDependencies.effect,
  );
  expect(consumerDependencies("react", "fresh").effect).toBe("~4.2.0");
});

test.each(["react", "ui"] as const)(
  "%s consumers require mutation-capable Convex storage",
  (profile) => {
    expect(consumerDependencies(profile, "baseline").convex).toBe("1.48.0");
    expect(consumerDependencies(profile, "fresh").convex).toBe("^1.48.0");
  },
);

test("the coherent baseline selects both moving Node companions; fresh resolution does not", () => {
  expect(consumerDependencies("react", "baseline")).toMatchObject({
    effect: "4.2.0",
    "@effect/platform-node": "4.2.0",
    "@effect/platform-node-shared": "4.2.0",
  });
  expect(consumerDependencies("react", "fresh")).toMatchObject({
    effect: "~4.2.0",
    "@effect/platform-node": "~4.2.0",
  });
  expect(consumerDependencies("react", "fresh")).not.toHaveProperty(
    "@effect/platform-node-shared",
  );
});

const checkPeers = (packages: ReadonlyArray<InstalledPackage>) =>
  peerProblemsInBun({ packages, rootResolutions: roots, directory: "/app" });

layer(NodeServices.layer)("consumer peer compatibility", (it) => {
  it.effect.each(["4.0.0", "4.0.1", "4.0.3"])(
    "rejects an exact-pinned host peer beside a caret peer at Effect %s",
    (version) =>
      Effect.gen(function* () {
        const problems = yield* checkPeers([
          effect(version),
          peer("exact-host", "4.0.0"),
          peer("@confect/server", "^4.0.1"),
        ]);
        expect(
          Array.filter(problems, (problem) => problem._tag === "InvalidPeer"),
        ).toMatchObject([
          {
            _tag: "InvalidPeer",
            package: version === "4.0.0" ? "@confect/server" : "exact-host",
          },
        ]);
      }),
  );
  it.effect(
    "detects transitive-minimum drift even with platform-node itself pinned",
    () =>
      Effect.gen(function* () {
        const stable = [
          effect("4.0.1"),
          peer("@effect/platform-node", "^4.0.1"),
          peer("@effect/platform-node-shared", "^4.0.1"),
        ];
        const stableProblems = yield* checkPeers(stable);
        expect(stableProblems).toEqual([]);
        const drifted = [
          ...stable.slice(0, 2),
          peer("@effect/platform-node-shared", "^4.0.3"),
        ];
        const problems = yield* checkPeers(drifted);
        expect(problems).toEqual([
          {
            _tag: "InvalidPeer",
            package: "@effect/platform-node-shared",
            dependency: "effect",
            expected: "^4.0.3",
            actual: "4.0.1",
          },
        ]);
      }),
  );
  it.effect(
    "optional absent peers are allowed, installed invalid optional peers are not",
    () =>
      Effect.gen(function* () {
        const entry = peer("optional", "^4.0.3");
        const optional = {
          ...entry,
          manifest: {
            ...entry.manifest,
            peerDependenciesMeta: { effect: { optional: true } },
          },
        };
        expect(
          graphProblems([{ ...optional, resolutions: {} }], [], {}, "/app"),
        ).toEqual([]);
        const problems = yield* checkPeers([optional, effect("4.0.1")]);
        expect(problems).toMatchObject([{ _tag: "InvalidPeer" }]);
      }),
  );
});

test.each([
  [0, "WARN Issues with peer dependencies found"],
  [0, "npm warn ERESOLVE overriding peer dependency"],
  [0, "unmet peer effect@4.0.0: found 4.0.1"],
  [0, "Ignored build scripts: esbuild"],
  [1, ""],
  [null, ""],
] as const)(
  "fails closed on installer exit %s and diagnostics %s",
  (status, output) => {
    expect(installProblems(status, output).length).toBeGreaterThan(0);
  },
);

test("does not confuse deprecation and funding notices with peer failures", () => {
  expect(
    installProblems(
      0,
      "npm warn deprecated old-package\n3 packages are looking for funding",
    ),
  ).toEqual([]);
});

test("checks pnpm's workspace peer rewriting against candidate versions, including unpublished bumps", () => {
  const source = {
    name: "@confect/server",
    version: "10.3.0",
    peerDependencies: { "@confect/core": "workspace:^", effect: "^4.0.1" },
  };
  const packed = {
    ...source,
    peerDependencies: { "@confect/core": "^10.3.0", effect: "^4.0.1" },
  };
  expect(
    packedManifestProblems(source, packed, { "@confect/core": "10.3.0" }),
  ).toEqual([]);
  expect(
    packedManifestProblems(source, source, { "@confect/core": "10.3.0" }),
  ).not.toEqual([]);
  expect(
    packedManifestProblems(
      source,
      {
        ...packed,
        peerDependencies: { ...packed.peerDependencies, effect: "4.0.1" },
      },
      { "@confect/core": "10.3.0" },
    ),
  ).not.toEqual([]);
  expect(source.peerDependencies["@confect/core"]).toBe("workspace:^");
});

test("requires the packed CLI to depend on the exact compiler candidate", () => {
  const source = {
    name: "@confect/cli",
    version: "13.0.0",
    dependencies: { "@confect/compiler": "workspace:*" },
  };
  const versions = { "@confect/compiler": "13.0.0" };
  const packed = { ...source, dependencies: versions };
  expect(packedManifestProblems(source, packed, versions)).toEqual([]);
  expect(packedManifestProblems(source, packed, {})).not.toEqual([]);
  expect(packedManifestProblems(source, source, versions)).not.toEqual([]);
  expect(
    packedManifestProblems(source, packed, { "@confect/compiler": "13.0.1" }),
  ).not.toEqual([]);
});

test("rejects registry siblings, missing candidates, linked source, and split Effect instances", () => {
  const candidate: Candidate = {
    manifest: { name: "@confect/core", version: "99.0.0" },
    tarball: "/artifacts/core.tgz",
    integrity: "sha512-example",
  };
  const graph: ReadonlyArray<InstalledPackage> = [
    {
      manifest: { name: "@confect/core", version: "10.2.0" },
      path: "/app/other-core",
      resolutions: {},
    },
    { ...effect("4.0.1"), path: "/workspace/effect" },
  ];
  expect(
    Array.map(
      graphProblems(
        graph,
        [candidate],
        { ...roots, "@confect/core": "/app/core" },
        "/app",
      ),
      (problem) => problem._tag,
    ),
  ).toEqual([
    "WrongCandidate",
    "ExternalPath",
    "SplitRuntime",
    "WrongCandidate",
  ]);
});
