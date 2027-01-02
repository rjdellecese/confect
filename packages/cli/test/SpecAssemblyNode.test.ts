import { Assert, Test } from "effect/testing";
import { pipe } from "effect/Function";
import * as Option from "effect/Option";
import * as String from "effect/String";
import * as NodePath from "@effect/platform-node/NodePath";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { specImportPathFromGenerated } from "@confect/cli/LeafModule";
import type { LeafModule } from "@confect/cli/LeafModule";
import { assemblyNodesFromLeaves, render } from "@confect/cli/SpecAssemblyNode";

const leaf = (
  relativePath: string,
  pathSegments: [string, ...Array<string>],
): LeafModule => ({
  relativePath,
  pathSegments,
  groupPathDot: Array.join(pathSegments, "."),
  exportName: pathSegments.at(-1)!,
  specImportPath: `../${pipe(relativePath, String.slice(0, -".ts".length))}`,
});

const discovered = (
  relativePath: string,
  pathSegments: [string, ...Array<string>],
) =>
  Effect.map(
    specImportPathFromGenerated(relativePath),
    (specImportPath): LeafModule => ({
      relativePath,
      pathSegments,
      groupPathDot: Array.join(pathSegments, "."),
      exportName: pathSegments.at(-1)!,
      specImportPath,
    }),
  );

export default Test.root("SpecAssemblyNode")(function* () {
  yield* Test.suite("SpecAssemblyNode")(function* () {
    yield* Test.test("assembledSpec builds nested imports from leaf modules")(
      function* () {
        const nodes = assemblyNodesFromLeaves([
          leaf("notesAndRandom/notes.spec.ts", ["notesAndRandom", "notes"]),
          leaf("notesAndRandom/random.spec.ts", ["notesAndRandom", "random"]),
          leaf("env.spec.ts", ["env"]),
        ]);
        const contents = yield* render(nodes);

        Assert.includes(contents, 'import envSpec from "../env.spec";');
        Assert.includes(
          contents,
          'import notesAndRandom_notesSpec from "../notesAndRandom/notes.spec";',
        );
        Assert.includes(
          contents,
          'import notesAndRandom_randomSpec from "../notesAndRandom/random.spec";',
        );
        Assert.includes(
          contents,
          `["notesAndRandom"]: GroupSpec_.addGroupsAt(GroupSpec_.make(), {
    ["notes"]: notesAndRandom_notesSpec,
    ["random"]: notesAndRandom_randomSpec,
  })`,
        );
        Assert.includes(contents, '["env"]: envSpec,');
        Assert.includes(contents, "}> = Spec.fromGroups({");
        Assert.notIncludes(contents, "as any");
        Assert.includes(contents, "const spec: Spec.Spec<");
        Assert.equals(
          Option.getOrNull(
            pipe(
              contents,
              String.replace("GroupSpec as GroupSpec_", "GroupSpec_"),
              String.match(/\bas\b/g),
            ),
          ),
          ["as"],
        );
        Assert.includes(contents, "}) as typeof spec;");
        // Group paths are resolved impl-side, so the assembled spec no longer
        // emits a `.addPath(...)` registration chain.
        Assert.notIncludes(contents, ".addPath(");
      },
    );

    yield* Test.test(
      "assembledSpec preserves a parent leaf when sibling subdirectory specs exist",
    )(function* () {
      const nodes = assemblyNodesFromLeaves([
        leaf("notes.spec.ts", ["notes"]),
        leaf("notes/archived.spec.ts", ["notes", "archived"]),
      ]);
      const contents = yield* render(nodes);

      Assert.includes(contents, 'import notesSpec from "../notes.spec";');
      Assert.includes(
        contents,
        'import notes_archivedSpec from "../notes/archived.spec";',
      );
      Assert.includes(
        contents,
        `["notes"]: GroupSpec_.addGroupsAt(notesSpec, {
    ["archived"]: notes_archivedSpec,
  })`,
      );
      Assert.notIncludes(contents, "GroupSpec_.make()");
    });

    yield* Test.test(
      "assembledSpec preserves leaf types in compact explicit annotations",
    )(function* () {
      const nodes = assemblyNodesFromLeaves([
        leaf("notes.spec.ts", ["notes"]),
        leaf("notes/archived.spec.ts", ["notes", "archived"]),
      ]);
      const contents = yield* render(nodes);

      Assert.includes(
        contents,
        'import { GroupSpec as GroupSpec_, Spec } from "@confect/core";',
      );
      Assert.includes(contents, "GroupSpec_.addGroupsAt(notesSpec, {");
      Assert.includes(
        contents,
        'GroupSpec_.AddGroups<typeof notesSpec, GroupSpec_.NamedAt<typeof notes_archivedSpec, "archived">>',
      );
      Assert.includes(contents, "const spec: Spec.Spec<");
    });

    yield* Test.test(
      "assembledSpec imports only Spec (not GroupSpec) for an empty spec",
    )(function* () {
      const contents = yield* render([]);

      Assert.includes(contents, 'import { Spec } from "@confect/core";');
      Assert.notIncludes(
        contents,
        'import { GroupSpec as GroupSpec_, Spec } from "@confect/core";',
      );
      Assert.includes(
        contents,
        "const spec: Spec.Spec = Spec.fromGroups({\n}) as typeof spec;",
      );
      Assert.includes(contents, "export default spec;");
    });

    yield* Test.test(
      "assembledSpec uses GroupSpec.make when a leafless descendant has children",
    )(function* () {
      const nodes = assemblyNodesFromLeaves([
        leaf("notes.spec.ts", ["notes"]),
        leaf("notes/archived/legacy.spec.ts", ["notes", "archived", "legacy"]),
      ]);
      const contents = yield* render(nodes);

      Assert.includes(
        contents,
        'import { GroupSpec as GroupSpec_, Spec } from "@confect/core";',
      );
      Assert.includes(
        contents,
        `["notes"]: GroupSpec_.addGroupsAt(notesSpec, {
    ["archived"]: GroupSpec_.addGroupsAt(GroupSpec_.make(), {
      ["legacy"]: notes_archived_legacySpec,
    }),
  })`,
      );
    });

    yield* Test.test(
      "assembledSpec gives every leaf a unique import binding when sibling specs share a basename",
    )(function* () {
      const leaves = [
        leaf("scripts/operational/inviteUser/mutations.spec.ts", [
          "scripts",
          "operational",
          "inviteUser",
          "mutations",
        ]),
        leaf("scripts/operational/inviteUser/queries.spec.ts", [
          "scripts",
          "operational",
          "inviteUser",
          "queries",
        ]),
        leaf("scripts/operational/seed/mutations.spec.ts", [
          "scripts",
          "operational",
          "seed",
          "mutations",
        ]),
        leaf("scripts/operational/seedTestUser/mutations.spec.ts", [
          "scripts",
          "operational",
          "seedTestUser",
          "mutations",
        ]),
        leaf("scripts/operational/seedTestUser/queries.spec.ts", [
          "scripts",
          "operational",
          "seedTestUser",
          "queries",
        ]),
      ];
      const nodes = assemblyNodesFromLeaves(leaves);
      const contents = yield* render(nodes);

      Assert.includes(
        contents,
        'import scripts_operational_inviteUser_mutationsSpec from "../scripts/operational/inviteUser/mutations.spec";',
      );
      Assert.includes(
        contents,
        'import scripts_operational_inviteUser_queriesSpec from "../scripts/operational/inviteUser/queries.spec";',
      );
      Assert.includes(
        contents,
        'import scripts_operational_seed_mutationsSpec from "../scripts/operational/seed/mutations.spec";',
      );
      Assert.includes(
        contents,
        'import scripts_operational_seedTestUser_mutationsSpec from "../scripts/operational/seedTestUser/mutations.spec";',
      );
      Assert.includes(
        contents,
        'import scripts_operational_seedTestUser_queriesSpec from "../scripts/operational/seedTestUser/queries.spec";',
      );

      const importLines = Array.filter(
        String.split(contents, "\n"),
        (line) =>
          pipe(line, String.startsWith("import ")) &&
          pipe(line, String.includes(".spec")),
      );
      Assert.strictEquals(importLines.length, leaves.length);

      Assert.includes(
        contents,
        '["mutations"]: scripts_operational_inviteUser_mutationsSpec,',
      );
      Assert.includes(
        contents,
        '["queries"]: scripts_operational_inviteUser_queriesSpec,',
      );
      Assert.includes(
        contents,
        '["mutations"]: scripts_operational_seed_mutationsSpec,',
      );
      Assert.includes(
        contents,
        '["mutations"]: scripts_operational_seedTestUser_mutationsSpec,',
      );
      Assert.includes(
        contents,
        '["queries"]: scripts_operational_seedTestUser_queriesSpec,',
      );
    });

    yield* Test.test(
      "assembledSpec assembles every leaf for a deep catalog layout",
    )(function* () {
      const nodes = assemblyNodesFromLeaves([
        leaf("remix/routes/_app/catalog.spec.ts", [
          "remix",
          "routes",
          "_app",
          "catalog",
        ]),
        leaf("remix/routes/_app/catalog/productId/queries.spec.ts", [
          "remix",
          "routes",
          "_app",
          "catalog",
          "productId",
          "queries",
        ]),
        leaf("remix/routes/_app/catalog/productId/variants.spec.ts", [
          "remix",
          "routes",
          "_app",
          "catalog",
          "productId",
          "variants",
        ]),
        leaf("remix/routes/_app/catalog/productId/details.spec.ts", [
          "remix",
          "routes",
          "_app",
          "catalog",
          "productId",
          "details",
        ]),
      ]);
      const contents = yield* render(nodes);

      Assert.includes(
        contents,
        "GroupSpec_.addGroupsAt(remix_routes__app_catalogSpec, {",
      );
      Assert.notIncludes(contents, ".addPath(");
    });
  });

  for (const { name, pathLayer, sep } of [
    { name: "posix", pathLayer: NodePath.layerPosix, sep: "/" },
    { name: "win32", pathLayer: NodePath.layerWin32, sep: "\\" },
  ] as const) {
    yield* Test.suite({
      label: `SpecAssemblyNode, discovered as ${name}`,
      shared: pathLayer,
    })(function* () {
      yield* Test.test("assembledSpec emits POSIX import specifiers")(
        function* () {
          const nodes = assemblyNodesFromLeaves([
            yield* discovered(`notesAndRandom${sep}notes.spec.ts`, [
              "notesAndRandom",
              "notes",
            ]),
            yield* discovered(
              `scripts${sep}operational${sep}seed${sep}mutations.spec.ts`,
              ["scripts", "operational", "seed", "mutations"],
            ),
            yield* discovered("env.spec.ts", ["env"]),
          ]);
          const contents = yield* render(nodes);

          Assert.includes(
            contents,
            'import notesAndRandom_notesSpec from "../notesAndRandom/notes.spec";',
          );
          Assert.includes(
            contents,
            'import scripts_operational_seed_mutationsSpec from "../scripts/operational/seed/mutations.spec";',
          );
          Assert.includes(contents, 'import envSpec from "../env.spec";');
          Assert.notIncludes(contents, "\\");
        },
      );
    });
  }
});
