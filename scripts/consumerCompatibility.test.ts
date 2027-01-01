import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Array from "effect/Array";
import { Assert, Test } from "effect/testing";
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
const checkPeers = (packages: ReadonlyArray<InstalledPackage>) =>
  peerProblemsInBun({ packages, rootResolutions: roots, directory: "/app" });

const peer = (name: string, range: string): InstalledPackage => ({
  path: `/app/${name}`,
  manifest: { name, version: "1.0.0", peerDependencies: { effect: range } },
  resolutions: roots,
});

export default Test.root("consumerCompatibility")(function* () {
  yield* Test.fn(
    "requires local candidate provenance, not merely matching registry versions",
  )(() => {
    const candidate: Candidate = {
      manifest: { name: "@confect/core", version: "99.0.0" },
      tarball: "/artifacts/core.tgz",
      integrity: "sha512-candidate",
    };
    Assert.equals(
      provenanceProblems(
        candidate,
        {
          resolved: "file:../artifacts/core.tgz",
          integrity: "sha512-candidate",
        },
        "/artifacts/core.tgz",
        "npm",
      ),
      [],
    );
    Assert.equals(
      provenanceProblems(
        candidate,
        { resolved: "file:../artifacts/core.tgz" },
        "/artifacts/core.tgz",
        "pnpm",
      ),
      [],
    );
    Assert.notEquals(
      provenanceProblems(
        candidate,
        {
          resolved: "https://registry.npmjs.org/core.tgz",
          integrity: "sha512-candidate",
        },
        "/artifacts/core.tgz",
        "npm",
      ),
      [],
    );
    Assert.notEquals(
      provenanceProblems(
        candidate,
        { resolved: "file:/other/core.tgz", integrity: "sha512-candidate" },
        "/other/core.tgz",
        "pnpm",
      ),
      [],
    );
    Assert.notEquals(
      provenanceProblems(
        candidate,
        { resolved: "file:/artifacts/core.tgz", integrity: "sha512-old" },
        "/artifacts/core.tgz",
        "npm",
      ),
      [],
    );
    Assert.notEquals(
      provenanceProblems(candidate, undefined, undefined, "pnpm"),
      [],
    );
  });

  yield* Test.fn(
    "both advertised profiles include the whole backend and CLI graph",
  )(() => {
    Assert.equals(profiles.react.packages, ["core", "server", "cli", "react"]);
    Assert.equals(profiles.ui.packages, ["core", "server", "cli", "js", "ui"]);
    Assert.strictEquals(consumerDependencies("ui", "baseline").effect, "4.2.2");
  });

  yield* Test.fn(
    "the ui profile's fresh lane resolves Effect within the patches @confect/ui accepts",
  )(() => {
    Assert.strictEquals(
      consumerDependencies("ui", "fresh").effect,
      uiManifest.peerDependencies.effect,
    );
    Assert.strictEquals(
      consumerDependencies("react", "fresh").effect,
      "~4.2.2",
    );
  });

  for (const profile of ["react", "ui"] as const) {
    yield* Test.fn(
      `${profile} consumers require mutation-capable Convex storage`,
    )(() => {
      Assert.strictEquals(
        consumerDependencies(profile, "baseline").convex,
        "1.48.0",
      );
      Assert.strictEquals(
        consumerDependencies(profile, "fresh").convex,
        "^1.48.0",
      );
    });
  }

  yield* Test.fn(
    "the coherent baseline selects both moving Node companions; fresh resolution does not",
  )(() => {
    const baseline = consumerDependencies("react", "baseline");
    Assert.strictEquals(baseline.effect, "4.2.2");
    Assert.strictEquals(baseline["@effect/platform-node"], "4.2.2");
    Assert.propertyEquals(baseline, "@effect/platform-node-shared", "4.2.2");
    const fresh = consumerDependencies("react", "fresh");
    Assert.strictEquals(fresh.effect, "~4.2.2");
    Assert.strictEquals(fresh["@effect/platform-node"], "~4.2.2");
    Assert.notHasProperty(fresh, "@effect/platform-node-shared");
  });

  yield* Test.suite({
    label: "consumer peer compatibility",
    shared: NodeServices.layer,
  })(function* () {
    for (const version of ["4.0.0", "4.0.1", "4.0.3"]) {
      yield* Test.test(
        `rejects an exact-pinned host peer beside a caret peer at Effect ${version}`,
      )(function* () {
        const problems = yield* checkPeers([
          effect(version),
          peer("exact-host", "4.0.0"),
          peer("@confect/server", "^4.0.1"),
        ]);
        const invalid = Array.filter(
          problems,
          (problem) => problem._tag === "InvalidPeer",
        );
        Assert.strictEquals(invalid.length, 1);
        Assert.strictEquals(
          invalid[0].package,
          version === "4.0.0" ? "@confect/server" : "exact-host",
        );
      });
    }
    yield* Test.test(
      "detects transitive-minimum drift even with platform-node itself pinned",
    )(function* () {
      const stable = [
        effect("4.0.1"),
        peer("@effect/platform-node", "^4.0.1"),
        peer("@effect/platform-node-shared", "^4.0.1"),
      ];
      const stableProblems = yield* checkPeers(stable);
      Assert.equals(stableProblems, []);
      const drifted = [
        ...stable.slice(0, 2),
        peer("@effect/platform-node-shared", "^4.0.3"),
      ];
      const problems = yield* checkPeers(drifted);
      Assert.equals(problems, [
        {
          _tag: "InvalidPeer",
          package: "@effect/platform-node-shared",
          dependency: "effect",
          expected: "^4.0.3",
          actual: "4.0.1",
        },
      ]);
    });
    yield* Test.test(
      "optional absent peers are allowed, installed invalid optional peers are not",
    )(function* () {
      const entry = peer("optional", "^4.0.3");
      const optional = {
        ...entry,
        manifest: {
          ...entry.manifest,
          peerDependenciesMeta: { effect: { optional: true } },
        },
      };
      Assert.equals(
        graphProblems([{ ...optional, resolutions: {} }], [], {}, "/app"),
        [],
      );
      const problems = yield* checkPeers([optional, effect("4.0.1")]);
      Assert.equals(
        Array.map(problems, (problem) => problem._tag),
        ["InvalidPeer"],
      );
    });
  });

  for (const [status, output] of [
    [0, "WARN Issues with peer dependencies found"],
    [0, "npm warn ERESOLVE overriding peer dependency"],
    [0, "unmet peer effect@4.0.0: found 4.0.1"],
    [0, "Ignored build scripts: esbuild"],
    [1, ""],
    [null, ""],
  ] as const) {
    yield* Test.fn(
      `fails closed on installer exit ${status} and diagnostics ${output}`,
    )(() => {
      Assert.greaterThan(installProblems(status, output).length, 0);
    });
  }

  yield* Test.fn(
    "does not confuse deprecation and funding notices with peer failures",
  )(() => {
    Assert.equals(
      installProblems(
        0,
        "npm warn deprecated old-package\n3 packages are looking for funding",
      ),
      [],
    );
  });

  yield* Test.fn(
    "checks pnpm's workspace peer rewriting against candidate versions, including unpublished bumps",
  )(() => {
    const source = {
      name: "@confect/server",
      version: "10.3.0",
      peerDependencies: { "@confect/core": "workspace:^", effect: "^4.0.1" },
    };
    const packed = {
      ...source,
      peerDependencies: { "@confect/core": "^10.3.0", effect: "^4.0.1" },
    };
    Assert.equals(
      packedManifestProblems(source, packed, { "@confect/core": "10.3.0" }),
      [],
    );
    Assert.notEquals(
      packedManifestProblems(source, source, { "@confect/core": "10.3.0" }),
      [],
    );
    Assert.notEquals(
      packedManifestProblems(
        source,
        {
          ...packed,
          peerDependencies: { ...packed.peerDependencies, effect: "4.0.1" },
        },
        { "@confect/core": "10.3.0" },
      ),
      [],
    );
    Assert.strictEquals(
      source.peerDependencies["@confect/core"],
      "workspace:^",
    );
  });

  yield* Test.fn(
    "rejects registry siblings, missing candidates, linked source, and split Effect instances",
  )(() => {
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
    Assert.equals(
      Array.map(
        graphProblems(
          graph,
          [candidate],
          { ...roots, "@confect/core": "/app/core" },
          "/app",
        ),
        (problem) => problem._tag,
      ),
      ["WrongCandidate", "ExternalPath", "SplitRuntime", "WrongCandidate"],
    );
  });
});
