import * as Confect from "@confect/alchemy";
import * as Cloud from "@confect/alchemy/Cloud";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import * as Alchemy from "alchemy";
import * as Namespace from "alchemy/Namespace";
import * as Output from "alchemy/Output";
import * as Provider from "alchemy/Provider";
import * as Resource from "alchemy/Resource";
import * as State from "alchemy/State";
import * as Array from "effect/Array";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as String from "effect/String";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as TestClock from "effect/testing/TestClock";
import { vi } from "vitest";
import {
  artifact,
  expectPrivate,
  push,
  withCopiedDigest,
} from "./fixtures/Release";

const token = "synthetic-private-team";
const Json = Schema.fromJsonString(Schema.Unknown);
const ProjectInput = Schema.Struct({ projectName: Schema.String });
const DeploymentInput = Schema.Struct({
  type: Schema.String,
  reference: Schema.optionalKey(Schema.String),
  isDefault: Schema.optionalKey(Schema.Boolean),
});
const KeyInput = Schema.Struct({
  name: Schema.String,
  allowedActions: Schema.Array(Schema.String),
  expiresAt: Schema.Finite,
});
const Identity = Schema.Struct({ id: Schema.String });
const Environment = Resource.Resource<
  Resource.Resource<
    "External.Environment",
    {
      deploymentId: number;
      revision: string;
    },
    { appliedRevision: string }
  >
>("External.Environment");

interface Run {
  readonly project?: string;
  readonly formerProject?: string;
  readonly archiveProject?: string;
  readonly creatingProject?: string;
  readonly observedProjectName?: string;
  readonly projectNameAtApply?: string;
  readonly projectNameRevision?: boolean;
  readonly renameBetweenReads?: boolean;
  readonly interruption?: {
    readonly started: Deferred.Deferred<void>;
    readonly revoked: (exact: boolean) => void;
  };
  readonly type?: Cloud.DeploymentDeclaration["type"];
  readonly force?: boolean;
  readonly failProjectReconcile?: boolean;
  readonly revision?: string;
  readonly build?: number;
  readonly remove?: boolean;
  readonly missing?: boolean;
  readonly expireBetweenReads?: boolean;
  readonly mismatch?: object;
  readonly badScope?: boolean;
  readonly lostKey?: boolean;
  readonly cleanupFailure?: boolean;
  readonly lostFinish?: boolean;
  readonly lostCreate?: boolean;
  readonly lostProject?: boolean;
  readonly wrongTeam?: boolean;
  readonly wrongKey?: boolean;
  readonly ambiguousKey?:
    | "name"
    | "previous"
    | "used"
    | "unreadable"
    | "managed"
    | "grant"
    | "tokenId"
    | "absent"
    | "collision";
  readonly rejectEnvironment?: boolean;
}

const seedProjectCheckpoint = Effect.fnUntraced(function* (fqn: string) {
  const state = yield* yield* State.State;
  const key = { stack: "Test", stage: "test", fqn };
  const current = yield* state.get(key);
  if (
    current === undefined ||
    State.isActionState(current) ||
    current.status !== "created"
  ) {
    return yield* Effect.die("Expected a created project");
  }
  yield* state.set({ ...key, value: { ...current, status: "creating" } });
});

const harness = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const dotAlchemy = yield* fileSystem.makeTempDirectoryScoped();
  const previewExpiration = (yield* Clock.currentTimeMillis) + 3_600_000;
  const createProject = vi.fn<(name: string) => void>();
  const projectId = (count = createProject.mock.calls.length) => 11 + count;
  const createDeployment =
    vi.fn<(input: typeof DeploymentInput.Type) => void>();
  const deployment = () => {
    const previous = createDeployment.mock.lastCall?.[0];
    const name = `synthetic-test-${createDeployment.mock.calls.length}`;
    return {
      name,
      deploymentUrl: `https://${name}.eu-west-1.convex.cloud`,
      kind: "cloud",
      id: createDeployment.mock.calls.length,
      deploymentType: previous?.type,
      previewIdentifier:
        previous?.type === "preview" ? previous.reference : null,
      reference:
        previous?.type === "preview"
          ? `preview/${previous.reference}`
          : previous?.reference,
      projectId: projectId(),
      region: "aws-eu-west-1",
      class: "s",
      createTime: 1,
      isDefault:
        previous?.isDefault ??
        (previous?.reference === undefined &&
          (previous?.type === "dev" || previous?.type === "prod")),
      expiresAt: previous?.type === "preview" ? previewExpiration : null,
    };
  };
  const run = Effect.fnUntraced(function* (options: Run = {}) {
    const build = yield* artifact(options.build ?? 1);
    const acquire = vi.fn<(input: typeof KeyInput.Type) => void>();
    const revoke = vi.fn<(exact: boolean) => void>();
    const syncEnvironment = vi.fn<(revision: string) => void>();
    const issue = vi.fn<(text: string) => void>();
    const route = vi.fn<(path: string) => void>();
    const beginApply = vi.fn<() => void>();
    const readProjectName = vi.fn<() => string | undefined>(() =>
      beginApply.mock.calls.length === 0
        ? options.observedProjectName
        : (options.projectNameAtApply ?? options.observedProjectName),
    );
    if (options.renameBetweenReads === true) {
      readProjectName
        .mockReturnValueOnce(undefined)
        .mockImplementation(() =>
          beginApply.mock.calls.length === 0 ? "renamed" : "renamed-again",
        );
    }
    const upload = push(
      options.lostFinish === true ? Response.json({}) : undefined,
    );
    const context = yield* Effect.context<never>();
    const runPromise = Effect.runPromiseWith(context);
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockImplementation((endpoint, init) =>
        runPromise(
          Effect.gen(function* () {
            const url = new URL(globalThis.String(endpoint));
            const current = deployment();
            const secret =
              options.ambiguousKey === "grant"
                ? token
                : "synthetic-private-deploy";
            const credential =
              options.ambiguousKey === "name"
                ? "ci"
                : `${current.deploymentType}:${options.wrongKey === true ? "other" : current.name}|${secret}`;
            const path = url.pathname;
            route(path);
            if (url.origin === current.deploymentUrl) {
              if (options.interruption !== undefined) {
                yield* Deferred.succeed(
                  options.interruption.started,
                  undefined,
                );
                return yield* Effect.never;
              }
              const text = yield* Effect.promise(() =>
                new Response(init?.body).text(),
              );
              if (
                !String.includes(credential)(text) ||
                String.includes(token)(text)
              ) {
                issue("wrong push credential");
              }
              return yield* Effect.promise(() => upload(endpoint, init));
            }
            const headers = new Headers(init?.headers);
            if (
              url.origin !== "https://api.convex.dev" ||
              headers.get("authorization") !== `Bearer ${token}` ||
              init?.redirect !== "manual"
            ) {
              issue("unexpected management request");
            }
            const body: unknown =
              init?.body === undefined || init.body === null
                ? undefined
                : yield* Effect.promise(() => new Response(init.body).json());
            const projects = Array.map(
              createProject.mock.calls,
              ([name], index) => ({
                id: projectId(index + 1),
                teamId: 8,
                slug: "notes",
                teamSlug: "team",
                name,
                createTime: 1,
                tags: [],
              }),
            );
            const project = Array.findFirst(
              projects,
              ({ id }) => path === `/v1/projects/${id}`,
            );
            if (project._tag === "Some") {
              expect(init?.method).toBe("GET");
              if (
                options.failProjectReconcile === true &&
                beginApply.mock.calls.length > 0
              ) {
                return Response.json({ message: token }, { status: 503 });
              }
              return Response.json({
                ...project.value,
                name: readProjectName() ?? project.value.name,
              });
            }
            switch (path) {
              case "/v1/token_details":
                return Response.json({
                  type: "teamToken",
                  teamId: options.wrongTeam === true ? 9 : 8,
                  name: "test",
                  createTime: 1,
                  id: 9,
                });
              case "/v1/teams/8/projects":
                return Response.json({
                  items: projects,
                  pagination: { hasMore: false },
                });
              case "/v1/teams/8/create_project": {
                const input =
                  yield* Schema.decodeUnknownEffect(ProjectInput)(body);
                createProject(input.projectName);
                return Response.json(
                  options.lostProject === true
                    ? {}
                    : {
                        id: projectId(),
                        projectId: projectId(),
                        slug: "notes",
                      },
                );
              }
              case `/v1/projects/${projectId()}/list_deployments`:
                return Response.json(
                  options.missing === true ||
                    current.id === 0 ||
                    (options.expireBetweenReads === true &&
                      Array.filter(
                        route.mock.calls,
                        ([requested]) => requested === path,
                      ).length > 1)
                    ? []
                    : [current],
                );
              case `/v1/projects/${projectId()}/create_deployment`: {
                const input =
                  yield* Schema.decodeUnknownEffect(DeploymentInput)(body);
                createDeployment(input);
                return Response.json(
                  options.lostCreate === true ? {} : deployment(),
                );
              }
              case `/v1/deployments/${current.name}`:
                return Response.json({ ...current, ...options.mismatch });
              case `/v1/deployments/${current.name}/list_deploy_keys`: {
                const issued = acquire.mock.lastCall?.[0];
                if (
                  issued !== undefined &&
                  options.ambiguousKey === "unreadable"
                ) {
                  return Response.json({ message: token }, { status: 403 });
                }
                const existing = {
                  id: 10,
                  name:
                    options.ambiguousKey === "collision" ? credential : "ci",
                  creationTime: 0,
                  allowedActions: ["deployment:deploy"],
                };
                return Response.json(
                  issued === undefined || options.ambiguousKey === "absent"
                    ? [existing]
                    : [
                        existing,
                        {
                          id:
                            options.ambiguousKey === "previous"
                              ? existing.id
                              : options.ambiguousKey === "tokenId"
                                ? 9
                                : 11,
                          managedBy:
                            options.ambiguousKey === "managed"
                              ? { oauthApp: "test" }
                              : null,
                          creationTime: 1,
                          lastUsedTime:
                            options.ambiguousKey === "used" ? 2 : null,
                          ...issued,
                          ...(options.badScope === true
                            ? { allowedActions: ["deployment:data:write"] }
                            : null),
                        },
                      ],
                );
              }
              case `/v1/deployments/${current.name}/create_deploy_key`: {
                const input = yield* Schema.decodeUnknownEffect(KeyInput)(body);
                acquire(input);
                return Response.json(
                  options.lostKey === true ? {} : { deployKey: credential },
                );
              }
              case `/v1/deployments/${current.name}/delete_deploy_key`: {
                const input = yield* Schema.decodeUnknownEffect(Identity)(body);
                revoke(input.id === credential);
                options.interruption?.revoked(input.id === credential);
                return options.cleanupFailure === true
                  ? Response.json({ message: token }, { status: 403 })
                  : Response.json({});
              }
              default:
                issue(path);
                return Response.json({}, { status: 400 });
            }
          }),
          { signal: init?.signal ?? undefined },
        ),
      );
    const providers = Layer.merge(
      Cloud.providers({ accessToken: Redacted.make(token) }),
      Provider.succeed(Environment, {
        reconcile: ({ news }) =>
          Effect.gen(function* () {
            yield* Effect.sync(() => syncEnvironment(news.revision));
            if (options.rejectEnvironment === true) {
              return yield* Effect.fail({ _tag: "RejectedEnvironment" });
            }
            return { appliedRevision: news.revision };
          }),
        delete: () => Effect.void,
      }),
    );
    const inspect = vi.fn<(message: string) => void>();
    const result = yield* Effect.gen(function* () {
      const stack = yield* Alchemy.Stack(
        "Test",
        { providers, state: Alchemy.localState() },
        Effect.gen(function* () {
          if (options.remove === true) {
            return {};
          }
          if (options.archiveProject !== undefined) {
            yield* Cloud.Project("Archive").pipe(
              Alchemy.renamedFrom(options.archiveProject),
            );
          }
          const declaration = Cloud.Project(options.project ?? "Notes");
          const project = yield* options.formerProject === undefined
            ? declaration
            : declaration.pipe(Alchemy.renamedFrom(options.formerProject));
          const backend = yield* Cloud.Deployment("Backend", {
            project,
            type: options.type ?? "dev",
          });
          const environment = yield* Environment("Environment", {
            deploymentId: backend.deploymentId,
            revision:
              options.projectNameRevision === true
                ? project.name
                : (options.revision ?? "a"),
          });
          const code = yield* Confect.Functions("Code", {
            deployment: backend,
            release: Cloud.release(build),
            configurationRevision: environment.appliedRevision,
          });
          return {
            projectName: project.name,
            url: code.origin,
            siteUrl: backend.siteUrl,
            digest: code.digest,
          };
        }),
      );
      return yield* Effect.gen(function* () {
        if (options.creatingProject !== undefined) {
          yield* seedProjectCheckpoint(options.creatingProject);
        }
        if (options.renameBetweenReads === true) {
          const beforeRename = yield* Alchemy.Plan.make(stack);
          expect(beforeRename.resources.Notes.action).toBe("noop");
          expect(beforeRename.resources.Environment.action).toBe("noop");
          expect(beforeRename.resources.Code.action).toBe("noop");
          expect(readProjectName).toHaveBeenCalledTimes(2);
        }
        if (options.expireBetweenReads === true) {
          const beforeExpiry = yield* Alchemy.Plan.make(stack);
          expect(beforeExpiry.resources.Backend.action).toBe("noop");
          expect(beforeExpiry.resources.Code.action).toBe("noop");
          expect(
            Array.filter(route.mock.calls, ([path]) =>
              String.endsWith("/list_deployments")(path),
            ),
          ).toHaveLength(1);
        }
        const planned = yield* Effect.exit(
          Alchemy.Plan.make(stack, { force: options.force ?? false }),
        );
        expect(acquire).not.toHaveBeenCalled();
        expect(upload).not.toHaveBeenCalled();
        expect(
          Array.some(route.mock.calls, ([path]) =>
            /create_|delete_/u.test(path),
          ),
        ).toBe(false);
        const description = Exit.isSuccess(planned)
          ? Alchemy.Plan.describePlan(planned.value)
          : null;
        const text = yield* Schema.encodeEffect(Json)(description);
        expectPrivate(text);
        const outcome = yield* planned.pipe(
          Effect.tap(() => Effect.sync(beginApply)),
          Effect.flatMap(Alchemy.apply),
          Effect.exit,
        );
        if (Exit.isFailure(outcome)) {
          outcome.cause.pipe(Cause.pretty, expectPrivate);
        }
        const state = yield* yield* State.State;
        const row = yield* state.get({
          stack: "Test",
          stage: "test",
          fqn: "Code",
        });
        const projectRow = yield* state.get({
          stack: "Test",
          stage: "test",
          fqn: options.project ?? "Notes",
        });
        return { description, outcome, row, projectRow };
      }).pipe(Effect.provide(stack.services));
    }).pipe(
      Effect.provideService(Alchemy.Stage, "test"),
      Effect.provideService(Alchemy.AlchemyContext, {
        dotAlchemy,
        dev: false,
        adopt: false,
      }),
      Effect.provideService(FetchHttpClient.Fetch, fetch),
      Alchemy.Events.onEvent((event) =>
        Schema.encodeEffect(Json)(event).pipe(
          Effect.map((text) => {
            expectPrivate(text);
            return inspect(text);
          }),
          Effect.orDie,
        ),
      ),
    );
    const files = yield* fileSystem.readDirectory(dotAlchemy, {
      recursive: true,
    });
    for (const file of files) {
      if (String.endsWith(".json")(file)) {
        const text = yield* fileSystem.readFileString(`${dotAlchemy}/${file}`);
        expectPrivate(text);
      }
    }
    expect(issue.mock.calls).toEqual([]);
    return {
      ...result,
      acquire,
      revoke,
      upload,
      syncEnvironment,
      inspect,
      createProject,
      createDeployment,
      route,
      digest: build.digest,
    };
  });
  return run;
});

layer(NodeServices.layer)("Cloud lifecycle", (it) => {
  it.effect.each(["A", "B"])(
    "replaces the backend when a fresh project reuses B as it moves to Archive (initial project: %s)",
    (project) =>
      Effect.gen(function* () {
        const run = yield* harness;
        const created = yield* run({ project });
        yield* created.outcome;
        if (project === "A") {
          const moved = yield* run({ project: "B", formerProject: "A" });
          yield* moved.outcome;
          expect(moved.upload).not.toHaveBeenCalled();
        }
        const reuse = { project: "B", archiveProject: "B" };
        const replacement = yield* run(reuse);
        expect(replacement.description?.resources).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ fqn: "Archive", action: "update" }),
            expect.objectContaining({ fqn: "B", action: "create" }),
            expect.objectContaining({ fqn: "Backend", action: "replace" }),
          ]),
        );
        yield* replacement.outcome;
        expect(replacement.createProject).toHaveBeenCalledTimes(2);
        expect(replacement.createDeployment).toHaveBeenCalledTimes(2);
        expect(replacement.projectRow).toMatchObject({
          attr: { projectId: 13 },
        });
        expect(replacement.route).toHaveBeenCalledWith(
          "/v1/projects/13/create_deployment",
        );
        expect(replacement.acquire).toHaveBeenCalledTimes(1);
        expect(replacement.upload).toHaveBeenCalledTimes(3);
        expect(replacement.row).toMatchObject({ attr: { deploymentId: 2 } });
        const settled = yield* run(reuse);
        yield* settled.outcome;
        expect(settled.createDeployment).toHaveBeenCalledTimes(2);
        expect(settled.upload).not.toHaveBeenCalled();
        const resumed = yield* run({ ...reuse, creatingProject: "B" });
        yield* resumed.outcome;
        expect(resumed.createDeployment).toHaveBeenCalledTimes(2);
        expect(resumed.row).toMatchObject({ attr: { deploymentId: 2 } });
      }),
  );
  it.effect.each(["Notes", "Moved"])(
    "keeps the backend when a creation checkpoint already has the identity for %s",
    (project) =>
      Effect.gen(function* () {
        const run = yield* harness;
        const created = yield* run();
        yield* created.outcome;
        const resumed = yield* run({
          creatingProject: "Notes",
          project,
          ...(project === "Notes" ? null : { formerProject: "Notes" }),
        });
        expect(resumed.description?.resources).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ fqn: project, action: "create" }),
            expect.objectContaining({ fqn: "Backend", action: "update" }),
          ]),
        );
        yield* resumed.outcome;
        expect(resumed.createProject).toHaveBeenCalledTimes(1);
        expect(resumed.createDeployment).toHaveBeenCalledTimes(1);
        expect(resumed.row).toMatchObject({ attr: { deploymentId: 1 } });
      }),
  );
  it.effect(
    "rejects conflicting code releases and revisions before a new stack can provision",
    () =>
      Effect.gen(function* () {
        const build = yield* artifact(1);
        const other = yield* artifact(2);
        const providers = Layer.merge(
          Cloud.providers({ accessToken: Redacted.make(token) }),
          Provider.succeed(Environment, {
            reconcile: ({ news }) =>
              Effect.succeed({ appliedRevision: news.revision }),
            delete: () => Effect.void,
          }),
        );
        const compile = (
          initial: "a" | "external" | undefined,
          repeated: "a" | "b" | "external" | Output.Output<string, never>,
          repeatedBuild = build,
        ) =>
          Alchemy.Stack(
            "Fresh",
            { providers, state: Alchemy.inMemoryState() },
            Effect.gen(function* () {
              const project = yield* Cloud.Project("Notes");
              const deployment = yield* Cloud.Deployment("Backend", {
                project,
                type: "dev",
              });
              const environment = yield* Environment("Environment", {
                deploymentId: deployment.deploymentId,
                revision: "a",
              });
              const first = yield* Confect.Functions("Code", {
                deployment,
                release: Cloud.release(build),
                ...(initial === undefined
                  ? null
                  : {
                      configurationRevision:
                        initial === "external"
                          ? environment.appliedRevision
                          : initial,
                    }),
              });
              const second = yield* Confect.Functions("Code", {
                deployment,
                release: Cloud.release(repeatedBuild),
                configurationRevision:
                  repeated === "external"
                    ? environment.appliedRevision
                    : repeated,
              });
              expect(second).toBe(first);
              return {};
            }),
          ).pipe(Effect.provideService(Alchemy.Stage, "test"));
        yield* compile("external", "external");
        yield* compile("a", "a");
        const copied = yield* Effect.exit(
          compile("a", "a", withCopiedDigest(other, build.digest)),
        );
        expect(Exit.isFailure(copied)).toBe(true);
        if (Exit.isFailure(copied)) {
          const diagnostic = Cause.pretty(copied.cause);
          expectPrivate(diagnostic);
          expect(diagnostic).toContain("Deployment artifact digest mismatch");
        }
        for (const conflict of [
          compile("external", "external", other),
          compile(undefined, "external"),
          compile("external", "a"),
          compile("a", "b"),
          compile("a", Output.literal("a")),
        ]) {
          const result = yield* Effect.exit(conflict);
          expect(Exit.isFailure(result)).toBe(true);
          if (Exit.isFailure(result)) {
            const diagnostic = Cause.pretty(result.cause);
            expectPrivate(diagnostic);
            expect(diagnostic).toContain(
              "Multiple Confect releases claimed Code",
            );
          }
        }
      }),
  );
  it.effect(
    "propagates a name read at apply when a project moves to another logical ID",
    () =>
      Effect.gen(function* () {
        const run = yield* harness;
        const created = yield* run({ projectNameRevision: true });
        yield* created.outcome;
        const move = {
          project: "Moved",
          formerProject: "Notes",
          projectNameRevision: true,
        };
        const moved = yield* run({ ...move, projectNameAtApply: "renamed" });
        const outputs = yield* moved.outcome;
        expect(outputs).toMatchObject({ projectName: "renamed" });
        expect(moved.projectRow).toMatchObject({
          attr: { projectId: 12, teamId: 8, name: "renamed" },
        });
        expect(moved.syncEnvironment).toHaveBeenCalledExactlyOnceWith(
          "renamed",
        );
        expect(moved.upload).toHaveBeenCalledTimes(3);
        expect(moved.row).toMatchObject({
          attr: { configurationRevision: "renamed" },
        });
        const settled = yield* run({ ...move, observedProjectName: "renamed" });
        yield* settled.outcome;
        expect(settled.description?.resources).toContainEqual(
          expect.objectContaining({ fqn: "Moved", action: "noop" }),
        );
        expect(settled.syncEnvironment).not.toHaveBeenCalled();
        expect(settled.upload).not.toHaveBeenCalled();
        expect(settled.createProject).toHaveBeenCalledTimes(1);
        expect(settled.createDeployment).toHaveBeenCalledTimes(1);
      }),
  );
  it.effect(
    "keeps name-driven configuration consistent during a project rename",
    () =>
      Effect.gen(function* () {
        const run = yield* harness;
        const created = yield* run({ projectNameRevision: true });
        yield* created.outcome;
        const renamed = yield* run({
          projectNameRevision: true,
          renameBetweenReads: true,
        });
        const outputs = yield* renamed.outcome;
        expect(outputs).toMatchObject({ projectName: "renamed-again" });
        expect(renamed.syncEnvironment).toHaveBeenCalledExactlyOnceWith(
          "renamed-again",
        );
        expect(renamed.syncEnvironment).toHaveBeenCalledBefore(renamed.acquire);
        expect(renamed.upload).toHaveBeenCalledTimes(3);
        expect(renamed.row).toMatchObject({
          attr: { configurationRevision: "renamed-again" },
        });
        const unchanged = yield* run({
          projectNameRevision: true,
          observedProjectName: "renamed-again",
        });
        yield* unchanged.outcome;
        expect(unchanged.syncEnvironment).not.toHaveBeenCalled();
        expect(unchanged.upload).not.toHaveBeenCalled();
      }),
  );
  it.effect(
    "refreshes a renamed project without replacing its deployment or pushing code",
    () =>
      Effect.gen(function* () {
        const run = yield* harness;
        const created = yield* run();
        yield* created.outcome;
        const renamed = yield* run({ observedProjectName: "renamed" });
        const renamedOutputs = yield* renamed.outcome;
        expect(renamedOutputs).toMatchObject({
          projectName: "renamed",
        });
        expect(renamed.description?.resources).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ fqn: "Notes", action: "update" }),
            expect.objectContaining({ fqn: "Backend", action: "noop" }),
            expect.objectContaining({ fqn: "Code", action: "noop" }),
          ]),
        );
        expect(renamed.projectRow).toMatchObject({
          attr: { projectId: 12, teamId: 8, name: "renamed" },
        });
        expect(renamed.acquire).not.toHaveBeenCalled();
        expect(renamed.upload).not.toHaveBeenCalled();
        const unchanged = yield* run({ observedProjectName: "renamed" });
        yield* unchanged.outcome;
        expect(unchanged.description?.resources).toContainEqual(
          expect.objectContaining({ fqn: "Notes", action: "noop" }),
        );
        const forced = yield* run({
          observedProjectName: "newer",
          force: true,
        });
        const forcedOutputs = yield* forced.outcome;
        expect(forcedOutputs).toMatchObject({ projectName: "newer" });
        expect(forced.createProject).toHaveBeenCalledTimes(1);
        expect(forced.createDeployment).toHaveBeenCalledTimes(1);
      }),
  );
  it.effect(
    "retries an interrupted deployment metadata update without pushing",
    () =>
      Effect.gen(function* () {
        const run = yield* harness;
        const created = yield* run();
        yield* created.outcome;
        const move = { project: "Moved", formerProject: "Notes" };
        const interrupted = yield* run({ ...move, mismatch: { id: 2 } });
        expect(Exit.isFailure(interrupted.outcome)).toBe(true);
        const recovered = yield* run(move);
        yield* recovered.outcome;
        expect(recovered.createDeployment).toHaveBeenCalledTimes(1);
        expect(recovered.upload.mock.calls.length).toBe(0);
      }),
  );
  it.effect(
    "replaces the backend when a new project reuses a former logical ID",
    () =>
      Effect.gen(function* () {
        const run = yield* harness;
        const created = yield* run();
        yield* created.outcome;
        const moved = yield* run({ project: "Moved", formerProject: "Notes" });
        yield* moved.outcome;
        expect(moved.upload).not.toHaveBeenCalled();
        expect(moved.createDeployment).toHaveBeenCalledTimes(1);
        const replacement = yield* run({ project: "Notes" });
        expect(replacement.description?.resources).toContainEqual(
          expect.objectContaining({ fqn: "Backend", action: "replace" }),
        );
        yield* replacement.outcome;
        expect(replacement.createProject).toHaveBeenCalledTimes(2);
        expect(replacement.createDeployment).toHaveBeenCalledTimes(2);
        expect(replacement.row).toMatchObject({ attr: { deploymentId: 2 } });
      }),
  );
  it.effect.each([true, false])(
    "keeps the backend after a moved project's failed rename reverts (keep renamedFrom: %s)",
    (keepFormerProject) =>
      Effect.gen(function* () {
        const run = yield* harness;
        const created = yield* run();
        yield* created.outcome;
        const move = { project: "Moved", formerProject: "Notes" };
        const moved = yield* run(move);
        yield* moved.outcome;
        const declaration = keepFormerProject ? move : { project: "Moved" };
        const failed = yield* run({
          ...declaration,
          observedProjectName: "temporary",
          failProjectReconcile: true,
        });
        expect(Exit.isFailure(failed.outcome)).toBe(true);
        expect(failed.projectRow).toMatchObject({ status: "updating" });
        const recovered = yield* run(declaration);
        yield* recovered.outcome;
        expect(recovered.projectRow).toMatchObject({ status: "updated" });
        expect(recovered.description?.resources).toContainEqual(
          expect.objectContaining({ fqn: "Backend", action: "noop" }),
        );
        expect(recovered.createProject).toHaveBeenCalledTimes(1);
        expect(recovered.createDeployment).toHaveBeenCalledTimes(1);
        expect(recovered.acquire).not.toHaveBeenCalled();
        expect(recovered.upload).not.toHaveBeenCalled();
        expect(recovered.row).toMatchObject({ attr: { deploymentId: 1 } });
      }),
  );
  it.effect(
    "replaces on a known type change while the same project is recovering",
    () =>
      Effect.gen(function* () {
        const run = yield* harness;
        const created = yield* run();
        yield* created.outcome;
        const failed = yield* run({ force: true, failProjectReconcile: true });
        expect(Exit.isFailure(failed.outcome)).toBe(true);
        expect(failed.projectRow).toMatchObject({ status: "updating" });
        const recovered = yield* run({ type: "prod" });
        yield* recovered.outcome;
        expect(recovered.createProject).toHaveBeenCalledTimes(1);
        expect(recovered.createDeployment).toHaveBeenCalledTimes(2);
        expect(recovered.createDeployment.mock.lastCall?.[0].type).toBe("prod");
        expect(recovered.upload).toHaveBeenCalledTimes(3);
        expect(recovered.row).toMatchObject({ attr: { deploymentId: 2 } });
      }),
  );
  it.effect(
    "rejects a different type or project for the same deployment in a namespace",
    () =>
      Effect.gen(function* () {
        const providers = Cloud.providers({
          accessToken: Redacted.make(token),
        });
        const compile = (
          projectName: string,
          type: Cloud.DeploymentDeclaration["type"],
        ) =>
          Alchemy.Stack(
            "Test",
            { providers, state: Alchemy.inMemoryState() },
            Effect.gen(function* () {
              const original = yield* Cloud.Project("Notes");
              const first = yield* Cloud.Deployment("Backend", {
                project: original,
                type: "prod",
              });
              const project = yield* Cloud.Project(projectName);
              yield* Cloud.Deployment("Backend", { project, type: "dev" }).pipe(
                Namespace.push("Separate"),
              );
              const second = yield* Cloud.Deployment("Backend", {
                project,
                type,
              });
              expect(second).toBe(first);
              return {};
            }),
          ).pipe(Effect.provideService(Alchemy.Stage, "test"));
        yield* compile("Notes", "prod");
        for (const conflict of [
          compile("Notes", "dev"),
          compile("Other", "prod"),
        ]) {
          const result = yield* Effect.exit(conflict);
          expect(Exit.isFailure(result)).toBe(true);
          if (Exit.isFailure(result)) {
            expect(Cause.pretty(result.cause)).toContain(
              "Conflicting declarations for Backend",
            );
          }
        }
      }),
  );

  it.effect("revokes the exact key on interruption", () =>
    Effect.gen(function* () {
      const run = yield* harness;
      const started = yield* Deferred.make<void>();
      const revoked = vi.fn<(exact: boolean) => void>();
      const applying = yield* run({ interruption: { started, revoked } }).pipe(
        Effect.forkChild,
      );
      yield* Deferred.await(started);
      yield* Fiber.interrupt(applying);
      expect(revoked).toHaveBeenCalledExactlyOnceWith(true);
    }),
  );
  it.effect(
    "fails closed after a lost project create reply without provisioning a duplicate",
    () =>
      Effect.gen(function* () {
        const run = yield* harness;
        const first = yield* run({ lostProject: true });
        expect(Exit.isFailure(first.outcome)).toBe(true);
        const retry = yield* run();
        expect(Exit.isFailure(retry.outcome)).toBe(true);
        expect(retry.createProject).toHaveBeenCalledTimes(1);
        expect(retry.createDeployment).not.toHaveBeenCalled();
      }),
  );
  it.effect(
    "replaces on a new project's deferred identity without changing teams",
    () =>
      Effect.gen(function* () {
        const run = yield* harness;
        const first = yield* run();
        yield* first.outcome;
        const denied = yield* run({ wrongTeam: true, force: true });
        expect(Exit.isFailure(denied.outcome)).toBe(true);
        expect(denied.acquire).not.toHaveBeenCalled();
        const replacement = yield* run({ project: "New" });
        yield* replacement.outcome;
        expect(replacement.createProject).toHaveBeenCalledTimes(2);
        expect(replacement.createDeployment).toHaveBeenCalledTimes(2);
        expect(replacement.row).toMatchObject({ attr: { deploymentId: 2 } });
      }),
  );
  it.effect.each([
    {
      kind: "local",
      creator: 1,
      port: 3210,
      deviceName: "local",
      isActive: true,
    },
    { id: 2 },
    { isDefault: true },
    { projectId: 13 },
    { reference: "other" },
    { deploymentType: "prod" },
    { name: "other" },
    { region: "aws-us-east-1" },
    { deploymentUrl: "https://other.convex.cloud" },
    {
      deploymentUrl:
        "https://synthetic-test-1.eu-west-1.convex.cloud.example.invalid",
    },
    { deploymentUrl: "https://synthetic-test-1.eu-west-1.convex.site" },
  ])("checks management metadata before issuing a key: %j", (mismatch) =>
    Effect.gen(function* () {
      const run = yield* harness;
      const result = yield* run({ mismatch });
      expect(Exit.isFailure(result.outcome)).toBe(true);
      expect(result.acquire).not.toHaveBeenCalled();
      expect(result.upload).not.toHaveBeenCalled();
      expect(result.row).toMatchObject({ status: "creating" });
    }),
  );

  it.effect(
    "keeps the acknowledged digest when revocation fails and preserves uncertainty on a lost commit",
    () =>
      Effect.gen(function* () {
        const run = yield* harness;
        const created = yield* run({ cleanupFailure: true });
        yield* created.outcome;
        expect(created.revoke).toHaveBeenCalledExactlyOnceWith(true);
        expect(created.inspect).toHaveBeenCalledWith(
          expect.stringContaining("Push committed."),
        );
        expect(created.row).toMatchObject({
          status: "created",
          attr: { digest: created.digest },
        });
        const failed = yield* run({
          build: 2,
          cleanupFailure: true,
          lostFinish: true,
        });
        expect(Exit.isFailure(failed.outcome)).toBe(true);
        if (Exit.isFailure(failed.outcome)) {
          expect(Cause.pretty(failed.outcome.cause)).toContain(
            "UnknownCommitOutcomeError",
          );
        }
        expect(failed.revoke).toHaveBeenCalledExactlyOnceWith(true);
        expect(failed.inspect).toHaveBeenCalledWith(
          expect.stringContaining("Push not acknowledged"),
        );
        expect(failed.row).toMatchObject({
          status: "updating",
          attr: { digest: created.digest },
        });
        const recovered = yield* run();
        yield* recovered.outcome;
        expect(recovered.upload).toHaveBeenCalledTimes(3);
        expect(recovered.revoke).toHaveBeenCalledExactlyOnceWith(true);
        expect(recovered.row).toMatchObject({
          status: "updated",
          attr: { digest: created.digest },
        });
      }),
  );

  it.effect(
    "revokes an unverified key, never guesses a lost key, then recovers",
    () =>
      Effect.gen(function* () {
        const run = yield* harness;
        const wrong = yield* run({ badScope: true });
        expect(Exit.isFailure(wrong.outcome)).toBe(true);
        expect(wrong.upload).not.toHaveBeenCalled();
        expect(wrong.revoke).toHaveBeenCalledExactlyOnceWith(true);
        const misrouted = yield* run({ wrongKey: true });
        expect(Exit.isFailure(misrouted.outcome)).toBe(true);
        expect(misrouted.upload).not.toHaveBeenCalled();
        expect(misrouted.revoke).not.toHaveBeenCalled();
        expect(misrouted.inspect).toHaveBeenCalledWith(
          expect.stringContaining("No automatic revocation"),
        );
        const lost = yield* run({ lostKey: true });
        expect(Exit.isFailure(lost.outcome)).toBe(true);
        expect(lost.acquire).toHaveBeenCalledTimes(1);
        expect(lost.inspect).toHaveBeenCalledWith(
          expect.stringContaining("1 matching keys"),
        );
        expect(lost.upload).not.toHaveBeenCalled();
        expect(lost.revoke).not.toHaveBeenCalled();
        const recovered = yield* run();
        yield* recovered.outcome;
        expect(recovered.createDeployment).toHaveBeenCalledTimes(1);
        expect(recovered.upload).toHaveBeenCalledTimes(3);
        expect(recovered.revoke).toHaveBeenCalledExactlyOnceWith(true);
      }),
  );

  it.effect(
    "never pushes or revokes ambiguous identifiers, existing keys or OAuth grants",
    () =>
      Effect.gen(function* () {
        const run = yield* harness;
        for (const ambiguousKey of [
          "name",
          "previous",
          "used",
          "unreadable",
          "managed",
          "grant",
          "tokenId",
          "absent",
          "collision",
        ] as const) {
          const failed = yield* run({ ambiguousKey });
          expect(Exit.isFailure(failed.outcome)).toBe(true);
          expect(failed.upload).not.toHaveBeenCalled();
          expect(failed.revoke).not.toHaveBeenCalled();
          expect(failed.inspect).toHaveBeenCalledWith(
            expect.stringContaining("No automatic revocation"),
          );
        }
      }),
  );

  it.effect(
    "uses one preview snapshot per plan and rereads on the same stack's next plan",
    () =>
      Effect.gen(function* () {
        const run = yield* harness;
        const first = yield* run({ type: "preview" });
        yield* first.outcome;
        yield* TestClock.adjust("1 hour");
        const next = yield* run({ type: "preview", expireBetweenReads: true });
        yield* next.outcome;
        expect(next.createDeployment).toHaveBeenCalledTimes(2);
        expect(next.upload).toHaveBeenCalledTimes(3);
        expect(next.row).toMatchObject({ attr: { deploymentId: 2 } });
      }),
  );

  it.effect(
    "doesn't adopt or overwrite a preview after an unacknowledged create",
    () =>
      Effect.gen(function* () {
        const run = yield* harness;
        const first = yield* run({ type: "preview", lostCreate: true });
        expect(Exit.isFailure(first.outcome)).toBe(true);
        const retry = yield* run({ type: "preview" });
        expect(Exit.isFailure(retry.outcome)).toBe(true);
        expect(retry.createDeployment).toHaveBeenCalledTimes(1);
        expect(retry.acquire).not.toHaveBeenCalled();
      }),
  );

  it.effect(
    "requires the preview identifier to agree with the stored reference before issuing a key",
    () =>
      Effect.gen(function* () {
        const run = yield* harness;
        const rejected = yield* run({
          type: "preview",
          mismatch: { previewIdentifier: "another-preview" },
        });
        expect(Exit.isFailure(rejected.outcome)).toBe(true);
        expect(rejected.acquire).not.toHaveBeenCalled();
        expect(rejected.upload).not.toHaveBeenCalled();
      }),
  );
  it.effect(
    "replaces an expired preview and invalidates code, but refuses to recreate durable data",
    () =>
      Effect.gen(function* () {
        const run = yield* harness;
        const first = yield* run({ type: "preview" });
        yield* first.outcome;
        expect(first.revoke).toHaveBeenCalledExactlyOnceWith(true);
        const unchanged = yield* run({ type: "preview" });
        yield* unchanged.outcome;
        expect(unchanged.acquire).not.toHaveBeenCalled();
        const hidden = yield* run({ type: "preview", missing: true });
        expect(Exit.isFailure(hidden.outcome)).toBe(true);
        expect(hidden.createDeployment).toHaveBeenCalledTimes(1);
        yield* TestClock.adjust("1 hour");
        const next = yield* run({ type: "preview", missing: true });
        yield* next.outcome;
        expect(next.createDeployment).toHaveBeenCalledTimes(2);
        const [firstRequest, replacement] = next.createDeployment.mock.calls;
        expect(firstRequest[0]).not.toHaveProperty("isDefault");
        expect(firstRequest[0].reference).toMatch(/^confect-[0-9a-f]{32}$/u);
        expect(replacement[0].reference).not.toEqual(firstRequest[0].reference);
        expect(next.row).toMatchObject({ attr: { deploymentId: 2 } });
        expect(next.revoke).toHaveBeenCalledExactlyOnceWith(true);
        const changed = yield* run({ type: "dev" });
        yield* changed.outcome;
        expect(changed.row).toMatchObject({ attr: { deploymentId: 3 } });
        const missing = yield* run({ missing: true });
        expect(Exit.isFailure(missing.outcome)).toBe(true);
        expect(missing.createDeployment).toHaveBeenCalledTimes(3);
        expect(missing.acquire).not.toHaveBeenCalled();
      }),
  );
  it.effect(
    "provisions once, orders external configuration before code, forces and retains",
    () =>
      Effect.gen(function* () {
        const run = yield* harness;
        const issuedAt = yield* Clock.currentTimeMillis;
        const first = yield* run();
        const outputs = yield* first.outcome;
        expect(outputs).toEqual({
          projectName: first.createProject.mock.lastCall?.[0],
          url: "https://synthetic-test-1.eu-west-1.convex.cloud",
          siteUrl: "https://synthetic-test-1.eu-west-1.convex.site",
          digest: first.digest,
        });
        expect(first.acquire).toHaveBeenCalledExactlyOnceWith({
          name: expect.stringMatching(/^confect-[a-f0-9]{32}$/u),
          allowedActions: ["deployment:deploy"],
          expiresAt: issuedAt + 3_600_000,
        });
        expect(first.syncEnvironment).toHaveBeenCalledBefore(first.acquire);
        expect(first.createDeployment).toHaveBeenCalledExactlyOnceWith({
          type: "dev",
          reference: expect.stringMatching(/^confect-[a-f0-9]{32}$/u),
        });
        expect(first.upload).toHaveBeenCalledTimes(3);
        expect(first.revoke).toHaveBeenCalledExactlyOnceWith(true);
        const noop = yield* run();
        yield* noop.outcome;
        expect(noop.acquire).not.toHaveBeenCalled();
        const denied = yield* run({ revision: "b", rejectEnvironment: true });
        expect(Exit.isFailure(denied.outcome)).toBe(true);
        expect(denied.acquire).not.toHaveBeenCalled();
        const changed = yield* run({ revision: "b" });
        yield* changed.outcome;
        expect(changed.syncEnvironment).toHaveBeenCalledBefore(changed.acquire);
        expect(changed.row).toMatchObject({
          attr: { configurationRevision: "b" },
        });
        const forced = yield* run({ revision: "b", force: true });
        yield* forced.outcome;
        expect(forced.upload).toHaveBeenCalledTimes(3);
        expect(forced.createProject).toHaveBeenCalledTimes(1);
        expect(forced.createDeployment).toHaveBeenCalledTimes(1);
        const removed = yield* run({ remove: true });
        yield* removed.outcome;
        expect(removed.row).toBeUndefined();
        expect(removed.route).not.toHaveBeenCalled();
      }),
  );
});
