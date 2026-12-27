import * as Array from "effect/Array";
import * as Match from "effect/Match";
import * as String from "effect/String";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import uiManifest from "../packages/ui/package.json" with { type: "json" };

export const Manifest = Schema.Struct({
  name: Schema.String,
  version: Schema.String,
  dependencies: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  peerDependencies: Schema.optional(
    Schema.Record(Schema.String, Schema.String),
  ),
  optionalDependencies: Schema.optional(
    Schema.Record(Schema.String, Schema.String),
  ),
  peerDependenciesMeta: Schema.optional(
    Schema.Record(
      Schema.String,
      Schema.Struct({ optional: Schema.optional(Schema.Boolean) }),
    ),
  ),
});
export type Manifest = typeof Manifest.Type;

export const profiles = {
  react: {
    packages: [
      "core",
      "server",
      "compiler",
      "bundle",
      "deploy",
      "cli",
      "react",
    ],
    hosts: { react: "^19.0.0" },
    baseline: { react: "19.3.0" },
  },
  ui: {
    packages: [
      "core",
      "server",
      "compiler",
      "bundle",
      "deploy",
      "cli",
      "js",
      "ui",
    ],
    hosts: { effect: uiManifest.peerDependencies.effect },
    baseline: {},
  },
} as const;
export type Profile = keyof typeof profiles;
export type Lane = "baseline" | "fresh";
export type Manager = "npm" | "pnpm";

export const consumerDependencies = (profile: Profile, lane: Lane) =>
  lane === "baseline"
    ? {
        effect: "4.2.0",
        convex: "1.48.0",
        "@effect/platform-node": "4.2.0",
        "@effect/platform-node-shared": "4.2.0",
        ...profiles[profile].baseline,
      }
    : {
        effect: "~4.2.0",
        convex: "^1.48.0",
        "@effect/platform-node": "~4.2.0",
        ...profiles[profile].hosts,
      };

export interface InstalledPackage {
  readonly path: string;
  readonly manifest: Manifest;
  readonly resolutions: Readonly<Record<string, string>>;
}

export interface Candidate {
  readonly manifest: Manifest;
  readonly tarball: string;
  readonly integrity: string;
}

export const provenanceProblems = (
  candidate: Candidate,
  resolution:
    | {
        readonly resolved?: string | undefined;
        readonly integrity?: string | undefined;
      }
    | undefined,
  resolvedFile: string | undefined,
  manager: Manager,
): ReadonlyArray<string> => [
  ...(resolution?.resolved !== undefined &&
  String.startsWith("file:")(resolution.resolved) &&
  resolvedFile === candidate.tarball
    ? []
    : ["Candidate was not installed from the intended tarball"]),
  ...(manager === "npm" && resolution?.integrity !== candidate.integrity
    ? ["Candidate tarball integrity differs from the npm lockfile"]
    : []),
];

export class ConsumerGateFailure extends Schema.TaggedError<ConsumerGateFailure>()(
  "ConsumerGateFailure",
  { phase: Schema.String, details: Schema.Unknown },
) {}

export interface GraphProblem {
  readonly _tag:
    | "MissingDependency"
    | "InvalidPeer"
    | "WrongCandidate"
    | "SplitRuntime"
    | "ExternalPath";
  readonly package: string;
  readonly dependency: string;
  readonly expected: string;
  readonly actual: string | null;
}

export const graphProblems = (
  packages: ReadonlyArray<InstalledPackage>,
  candidates: ReadonlyArray<Candidate>,
  rootResolutions: Readonly<Record<string, string>>,
  directory: string,
): ReadonlyArray<GraphProblem> => {
  const byPath = new Map(Array.map(packages, (entry) => [entry.path, entry]));
  const cohort = new Map(
    Array.map(candidates, (entry) => [entry.manifest.name, entry]),
  );
  const problems: Array<GraphProblem> = [];
  for (const entry of packages) {
    const { manifest } = entry;
    if (!String.startsWith(`${directory}/`)(entry.path)) {
      problems.push({
        _tag: "ExternalPath",
        package: manifest.name,
        dependency: manifest.name,
        expected: directory,
        actual: entry.path,
      });
    }
    if (String.startsWith("@confect/")(manifest.name)) {
      const candidate = cohort.get(manifest.name);
      if (
        candidate === undefined ||
        manifest.version !== candidate.manifest.version ||
        entry.path !== rootResolutions[manifest.name]
      ) {
        problems.push({
          _tag: "WrongCandidate",
          package: manifest.name,
          dependency: manifest.name,
          expected: candidate?.manifest.version ?? "candidate cohort only",
          actual: manifest.version,
        });
      }
    }
    if (manifest.name === "effect" && entry.path !== rootResolutions.effect) {
      problems.push({
        _tag: "SplitRuntime",
        package: manifest.name,
        dependency: "effect",
        expected: rootResolutions.effect ?? "root Effect",
        actual: entry.path,
      });
    }
    for (const [name, range] of Record.toEntries(
      manifest.peerDependencies ?? {},
    )) {
      const peer = byPath.get(entry.resolutions[name] ?? "");
      if (
        peer === undefined &&
        manifest.peerDependenciesMeta?.[name]?.optional === true
      ) {
        continue;
      }
      if (
        peer === undefined ||
        !Bun.semver.satisfies(peer.manifest.version, range)
      ) {
        problems.push({
          _tag: "InvalidPeer",
          package: manifest.name,
          dependency: name,
          expected: range,
          actual: peer?.manifest.version ?? null,
        });
      }
    }
    for (const name of Record.keys(manifest.dependencies ?? {})) {
      if (
        (entry.resolutions[name] === undefined ||
          entry.resolutions[name] === "") &&
        (manifest.optionalDependencies?.[name] === undefined ||
          manifest.optionalDependencies[name] === "")
      ) {
        problems.push({
          _tag: "MissingDependency",
          package: manifest.name,
          dependency: name,
          expected: "installed dependency",
          actual: null,
        });
      }
    }
  }
  for (const candidate of candidates) {
    if (!byPath.has(rootResolutions[candidate.manifest.name] ?? "")) {
      problems.push({
        _tag: "WrongCandidate",
        package: "consumer",
        dependency: candidate.manifest.name,
        expected: candidate.manifest.version,
        actual: null,
      });
    }
  }
  return problems;
};

export const installProblems = (
  status: number | null,
  output: string,
): ReadonlyArray<string> => [
  ...(status === 0 ? [] : [`Installer exited ${status}`]),
  ...(/\b(?:ERESOLVE|ELSPROBLEMS|ERR_PNPM_[A-Z_]+)\b|(?:unmet|invalid|missing|conflicting) peer|peer dep(?:endency|endencies)? (?:issue|warning)|issues with peer dependencies|overriding peer dependency/i.test(
    output,
  )
    ? ["Installer reported dependency problems"]
    : []),
  ...(/ignored build scripts|unapproved build|blocked.*(?:build|script)/i.test(
    output,
  )
    ? ["Installer did not run required build scripts"]
    : []),
];

export const packedManifestProblems = (
  source: Manifest,
  packed: Manifest,
  versions: Readonly<Record<string, string>>,
): ReadonlyArray<string> => {
  const fields = [
    "dependencies",
    "peerDependencies",
    "optionalDependencies",
  ] as const;
  return [
    ...(source.name !== packed.name || source.version !== packed.version
      ? ["Packed identity differs from source"]
      : []),
    ...Array.flatMap(fields, (field) => [
      ...Array.flatMap(
        Record.toEntries(source[field] ?? {}),
        ([name, range]) => {
          const expected = Record.has(versions, name)
            ? Match.value(range).pipe(
                Match.when("workspace:^", () => `^${versions[name]}`),
                Match.when("workspace:*", () => versions[name]),
                Match.orElse((literal) => literal),
              )
            : range;
          return String.startsWith("workspace:")(expected) ||
            packed[field]?.[name] !== expected
            ? [
                `${field}.${name}: expected ${expected}, got ${packed[field]?.[name]}`,
              ]
            : [];
        },
      ),
      ...Array.flatMap(Record.keys(packed[field] ?? {}), (name) =>
        Record.has(source[field] ?? {}, name)
          ? []
          : [`Unexpected ${field}.${name}`],
      ),
    ]),
  ];
};
