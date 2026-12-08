import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, expect, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";
import * as String from "effect/String";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import docsConfig from "../apps/docs/docs.json";

const subprocessTimeout = 20_000;

const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const { join, resolve } = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner;
  const script = resolve(import.meta.dirname, "prepareDocs.sh");
  const directory = yield* fs.makeTempDirectoryScoped({
    prefix: "confect-docs-",
  });
  const source = join(directory, "source");
  const destination = join(directory, "release");
  yield* fs.makeDirectory(source);
  const run = Effect.fnUntraced(function* (
    program: string,
    args: ReadonlyArray<string>,
  ) {
    const handle = yield* spawner.spawn(
      ChildProcess.make(program, args, { cwd: source, stdin: "ignore" }),
    );
    return yield* Effect.all(
      {
        exitCode: handle.exitCode,
        stdout: handle.stdout.pipe(Stream.decodeText(), Stream.mkString),
        stderr: handle.stderr.pipe(Stream.decodeText(), Stream.mkString),
      },
      { concurrency: "unbounded" },
    );
  }, Effect.scoped);
  const git = Effect.fnUntraced(function* (...args: Array<string>) {
    const { exitCode, stdout, stderr } = yield* run("git", args);
    assert.strictEqual(exitCode, 0, stderr);
    return String.trim(stdout);
  });
  const write = Effect.fnUntraced(function* (path: string, contents: string) {
    const file = join(source, path);
    yield* fs.makeDirectory(resolve(file, ".."), { recursive: true });
    yield* fs.writeFileString(file, contents);
  });
  yield* git("init", "--initial-branch=main");
  yield* git("config", "user.name", "Docs Snapshot Test");
  yield* git("config", "user.email", "docs-test@example.invalid");
  yield* write("apps/docs/docs.json", '{"navigation":{"groups":[]}}\n');
  yield* write("apps/docs/old.mdx", "Old docs");
  yield* write("packages/core/package.json", '{"version":"10.0.0"}');
  yield* write(".github/workflows/stale.yml", "name: Stale deployment");
  yield* write(".docs-release.json", "{}");
  yield* git("add", ".");
  yield* git("commit", "-m", "Initial fixture");
  yield* git("tag", "@confect/core@10.0.0");
  yield* git("branch", "release");
  yield* git("worktree", "add", destination, "release");
  yield* git("rm", "apps/docs/old.mdx");
  yield* write("apps/docs/current.mdx", "Current docs");
  yield* git("add", ".");
  yield* git("commit", "-m", "Update fixture docs");
  const sha = yield* git("rev-parse", "HEAD");
  yield* git("update-ref", "refs/remotes/origin/main", sha);
  const prepare = (ref = sha, target = destination) =>
    run("bash", [script, ref, target]);
  const expectRejected = Effect.fnUntraced(function* (
    ref = sha,
    target = destination,
  ) {
    const { exitCode, stdout } = yield* prepare(ref, target);
    assert.notStrictEqual(exitCode, 0, stdout);
  });
  const addGenerator = Effect.gen(function* () {
    yield* write(
      "package.json",
      '{"type":"module","scripts":{"docs:api":"node scripts/docsApi.ts"}}',
    );
    yield* write("packages/core/src/Api.ts", "Selected source API");
    yield* write("apps/docs/.gitignore", "api/reference/\n");
    yield* write(
      "scripts/docsApi.ts",
      `
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
assert.equal(process.argv[2], "--check");
assert.equal(process.argv[3], "--out");
const output = process.argv[4];
assert.notEqual(resolve(output), resolve("apps/docs"));
const source = readFileSync("packages/core/src/Api.ts", "utf8");
const sha = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
mkdirSync(join(output, "api/reference"), { recursive: true });
writeFileSync(join(output, "api/reference/source.mdx"), sha + "\\n" + source);
writeFileSync(join(output, "docs.json"), JSON.stringify({ navigation: { groups: [{ group: "API Reference", pages: ["api/reference/source"] }] } }));
if (source === "invalid") process.exit(1);
`,
    );
    yield* git("add", ".");
    yield* git("commit", "-m", "Add fixture generator");
    yield* git("update-ref", "refs/remotes/origin/main", "HEAD");
    return yield* git("rev-parse", "HEAD");
  });
  return {
    source,
    destination,
    git,
    write,
    sha,
    prepare,
    expectRejected,
    addGenerator,
  };
});

type NavigationPage =
  | string
  | { readonly pages: ReadonlyArray<NavigationPage> };

const navigationPages = (pages: ReadonlyArray<NavigationPage>): Array<string> =>
  Array.flatMap(pages, (page) =>
    typeof page === "string" ? [page] : navigationPages(page.pages),
  );

layer(NodeServices.layer)("prepareDocs", (it) => {
  it.effect(
    "stages an exact docs snapshot and removes stale deployment workflows without changing history",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { join } = yield* Path.Path;
        const { destination, git, prepare } = yield* fixture;
        const before = yield* git("rev-parse", "release");
        const first = yield* prepare();
        assert.strictEqual(first.exitCode, 0, first.stderr);
        const files = yield* git("-C", destination, "ls-files");
        expect(String.split("\n")(files)).toEqual([
          "apps/docs/current.mdx",
          "apps/docs/docs.json",
        ]);
        const currentDocs = yield* fs.readFileString(
          join(destination, "apps/docs/current.mdx"),
        );
        expect(currentDocs).toBe("Current docs");
        const after = yield* git("rev-parse", "release");
        expect(after).toBe(before);
        yield* git("-C", destination, "commit", "-m", "Deploy fixture docs");
        const second = yield* prepare();
        assert.strictEqual(second.exitCode, 0, second.stderr);
        const status = yield* git("-C", destination, "status", "--porcelain");
        expect(status).toBe("");
      }),
    subprocessTimeout,
  );

  it.effect(
    "requires a full commit SHA reachable from main before changing the destination",
    () =>
      Effect.gen(function* () {
        const { destination, git, expectRejected } = yield* fixture;
        for (const ref of [
          "main",
          "--output=unexpected",
          String.repeat(40)("f"),
        ]) {
          yield* expectRejected(ref);
        }
        yield* git("tag", "-a", "annotated", "-m", "Annotated fixture tag");
        const annotated = yield* git("rev-parse", "annotated");
        yield* expectRejected(annotated);
        yield* git("checkout", "-b", "unmerged");
        yield* git("commit", "--allow-empty", "-m", "Unmerged fixture");
        const unmerged = yield* git("rev-parse", "HEAD");
        yield* expectRejected(unmerged);
        const status = yield* git("-C", destination, "status", "--porcelain");
        expect(status).toBe("");
      }),
    subprocessTimeout,
  );

  it.effect(
    "rejects the source checkout, non-root destinations, and dirty release checkouts",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { join } = yield* Path.Path;
        const { source, destination, expectRejected, sha, git } =
          yield* fixture;
        yield* expectRejected(sha, source);
        yield* expectRejected(sha, join(destination, "apps/docs"));
        yield* fs.writeFileString(join(destination, "untracked"), "keep me");
        yield* expectRejected();
        const untrackedText = yield* fs.readFileString(
          join(destination, "untracked"),
        );
        expect(untrackedText).toBe("keep me");
        yield* fs.remove(join(destination, "untracked"));
        yield* git("-C", destination, "checkout", "--detach");
        yield* expectRejected();
      }),
    subprocessTimeout,
  );

  it.effect(
    "redirects legacy guide groups without inventing versioned API reference routes",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { resolve } = yield* Path.Path;
        const legacyGroups = [
          "Getting Started",
          "Concepts",
          "Server",
          "Clients",
          "Guides",
        ];
        const guideTabs = Array.filter(
          docsConfig.navigation.tabs,
          (tab) => tab.tab === "Guides",
        );
        expect(guideTabs).toHaveLength(1);
        const groups = Array.filter(
          Array.flatMap(
            guideTabs,
            (
              tab,
            ): ReadonlyArray<{
              group: string;
              pages: ReadonlyArray<NavigationPage>;
            }> => tab.groups,
          ),
          (group) => legacyGroups.includes(group.group),
        );
        expect(Array.map(groups, (group) => group.group)).toEqual(legacyGroups);
        const pages = Array.flatMap(groups, (group) =>
          navigationPages(group.pages),
        );
        expect(docsConfig.redirects).toEqual(
          Array.flatMap(["v9", "v10"], (version) =>
            Array.map(pages, (page) => ({
              source: `/${version}/${page}`,
              destination: `/${page}`,
            })),
          ),
        );
        for (const page of pages) {
          const pageExists = yield* fs.exists(
            resolve(import.meta.dirname, `../apps/docs/${page}.mdx`),
          );
          expect(pageExists).toBe(true);
        }
        expect(docsConfig.navigation).not.toHaveProperty("versions");
      }),
  );

  it.effect(
    "rejects prereleases, retired v9, and stable versions without a published ancestor tag",
    () =>
      Effect.gen(function* () {
        const { destination, git, write, expectRejected, sha } = yield* fixture;
        for (const version of ["10.0.0-next.1", "9.0.0", "10.1.0"]) {
          yield* write(
            "packages/core/package.json",
            `{"version":"${version}"}`,
          );
          yield* git("add", ".");
          yield* git("commit", "-m", "Change fixture version");
          yield* git("update-ref", "refs/remotes/origin/main", "HEAD");
          const shaForVersion = yield* git("rev-parse", "HEAD");
          yield* expectRejected(shaForVersion);
        }
        yield* git("tag", "-d", "@confect/core@10.0.0");
        yield* git("tag", "@confect/core@10.0.0");
        yield* git("checkout", "--detach", sha);
        yield* expectRejected(sha);
        const status = yield* git("-C", destination, "status", "--porcelain");
        expect(status).toBe("");
      }),
    subprocessTimeout,
  );

  it.effect(
    "generates the selected source snapshot including ignored API pages without changing source files",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { join } = yield* Path.Path;
        const { source, destination, git, write, prepare, addGenerator } =
          yield* fixture;
        const selected = yield* addGenerator;
        yield* write("packages/core/src/Api.ts", "Later main API");
        yield* write("scripts/docsApi.ts", "process.exit(1);\n");
        yield* git("add", ".");
        yield* git("commit", "-m", "Change later main API");
        yield* git("update-ref", "refs/remotes/origin/main", "HEAD");
        yield* git("checkout", "--detach", selected);
        const first = yield* prepare(selected);
        assert.strictEqual(first.exitCode, 0, first.stderr);
        const generated = yield* fs.readFileString(
          join(destination, "apps/docs/api/reference/source.mdx"),
        );
        expect(generated).toBe(`${selected}\nSelected source API`);
        const files = yield* git("-C", destination, "ls-files");
        expect(files).toContain("apps/docs/api/reference/source.mdx");
        const config = yield* fs.readFileString(
          join(destination, "apps/docs/docs.json"),
        );
        expect(config).toContain("api/reference/source");
        const sourceStatus = yield* git("status", "--porcelain", "--ignored");
        expect(sourceStatus).toBe("");
        const originalConfig = yield* fs.readFileString(
          join(source, "apps/docs/docs.json"),
        );
        expect(originalConfig).toBe('{"navigation":{"groups":[]}}\n');
        yield* git(
          "-C",
          destination,
          "commit",
          "-m",
          "Deploy generated fixture docs",
        );
        const second = yield* prepare(selected);
        assert.strictEqual(second.exitCode, 0, second.stderr);
        const status = yield* git("-C", destination, "status", "--porcelain");
        expect(status).toBe("");
      }),
    subprocessTimeout,
  );

  it.effect(
    "leaves the destination untouched when API validation fails after writing generated files",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { join } = yield* Path.Path;
        const { destination, git, write, expectRejected, addGenerator } =
          yield* fixture;
        yield* addGenerator;
        yield* write("packages/core/src/Api.ts", "invalid");
        yield* git("add", ".");
        yield* git("commit", "-m", "Invalidate fixture API");
        yield* git("update-ref", "refs/remotes/origin/main", "HEAD");
        const before = yield* git("-C", destination, "write-tree");
        const invalid = yield* git("rev-parse", "HEAD");
        yield* expectRejected(invalid);
        const after = yield* git("-C", destination, "write-tree");
        expect(after).toBe(before);
        const status = yield* git(
          "-C",
          destination,
          "status",
          "--porcelain",
          "--ignored",
        );
        expect(status).toBe("");
        const oldDocs = yield* fs.readFileString(
          join(destination, "apps/docs/old.mdx"),
        );
        expect(oldDocs).toBe("Old docs");
        const sourceStatus = yield* git("status", "--porcelain", "--ignored");
        expect(sourceStatus).toBe("");
      }),
    subprocessTimeout,
  );

  it.effect(
    "rejects mismatched HEAD and staged or unstaged source changes before publication",
    () =>
      Effect.gen(function* () {
        const { destination, git, write, expectRejected, addGenerator } =
          yield* fixture;
        const selected = yield* addGenerator;
        yield* git("commit", "--allow-empty", "-m", "Advance source HEAD");
        yield* git("update-ref", "refs/remotes/origin/main", "HEAD");
        yield* expectRejected(selected);
        yield* git("checkout", "--detach", selected);
        yield* write("packages/core/src/Api.ts", "Uncommitted API");
        yield* expectRejected(selected);
        yield* git("add", ".");
        yield* expectRejected(selected);
        const status = yield* git(
          "-C",
          destination,
          "status",
          "--porcelain",
          "--ignored",
        );
        expect(status).toBe("");
      }),
    subprocessTimeout,
  );

  it.effect(
    "rejects missing docs and symlinks before removing any destination files",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const { join } = yield* Path.Path;
        const { source, destination, git, expectRejected } = yield* fixture;
        yield* git("rm", "apps/docs/docs.json");
        yield* git("commit", "-m", "Remove fixture config");
        yield* git("update-ref", "refs/remotes/origin/main", "HEAD");
        const missingDocs = yield* git("rev-parse", "HEAD");
        yield* expectRejected(missingDocs);
        yield* git(
          "restore",
          "--source=HEAD~1",
          "--staged",
          "--worktree",
          "apps/docs/docs.json",
        );
        yield* fs.symlink("../../.github", join(source, "apps/docs/escape"));
        yield* git("add", ".");
        yield* git("commit", "-m", "Add fixture symlink");
        yield* git("update-ref", "refs/remotes/origin/main", "HEAD");
        const symlink = yield* git("rev-parse", "HEAD");
        yield* expectRejected(symlink);
        const status = yield* git("-C", destination, "status", "--porcelain");
        expect(status).toBe("");
      }),
    subprocessTimeout,
  );
});
