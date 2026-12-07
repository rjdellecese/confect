import * as CustomRoleId from "@confect/platform/CustomRoleId";
import * as DeploymentReference from "@confect/platform/DeploymentReference";
import * as ManagementClient from "@confect/platform/ManagementClient";
import * as MemberId from "@confect/platform/MemberId";
import * as ProjectSlug from "@confect/platform/ProjectSlug";
import * as TeamSlug from "@confect/platform/TeamSlug";
import type * as PlatformError from "@confect/platform/PlatformError";
import { expect, layer } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as String from "effect/String";
import type * as ConvexCodes from "../ConvexCodes.js";
import * as Sandbox from "./Sandbox.js";

const makeFixture = Effect.gen(function* () {
  const now = yield* Clock.currentTimeMillis;
  const client = yield* Sandbox.managementClient;
  const teamId = yield* Sandbox.tokenTeamId(client);
  const created = yield* Sandbox.scopedProject(client, teamId, {
    projectName: Sandbox.projectName("management"),
    deploymentType: "prod",
  });
  const other = yield* Sandbox.scopedProject(client, teamId, {
    projectName: Sandbox.projectName("management-other"),
  });
  const project = yield* client.getProject(created.projectId);
  const otherProject = yield* client.getProject(other.projectId);
  const production = yield* client.getProjectDeployment(project.id, {
    defaultProd: true,
  });
  const staging = DeploymentReference.DeploymentReference.make("staging");
  yield* client.createDeployment(project.id, {
    type: "prod",
    reference: staging,
  });
  const { deployKey } = yield* client.createDeployKey(production.name, {
    name: "confect-platform-test",
  });
  const { previewDeployKey } = yield* client.createPreviewDeployKey(
    project.id,
    { name: "confect-platform-test" },
  );
  return {
    client,
    teamId,
    auditRange: { from: now - 60_000, to: now },
    tomorrow: now + 86_400_000,
    project,
    otherProject,
    production,
    staging,
    withDeployKey: yield* ManagementClient.make(deployKey),
    withPreviewDeployKey: yield* ManagementClient.make(previewDeployKey),
    withUndecodableToken: yield* ManagementClient.make(
      Redacted.make("not-an-access-token"),
    ),
    withEmptyToken: yield* ManagementClient.make(Redacted.make("")),
  };
});

class Fixture extends Context.Service<
  Fixture,
  Effect.Success<typeof makeFixture>
>()("@confect/platform/test/cloud/ManagementClient.test/Fixture") {}

const FixtureLayer = Layer.effect(Fixture, makeFixture).pipe(
  Layer.provide(FetchHttpClient.layer),
);

interface Case {
  readonly operation: string;
  readonly code: ConvexCodes.Code;
  readonly when: string;
  readonly run: (
    fixture: Fixture["Service"],
  ) => Effect.Effect<unknown, PlatformError.PlatformError>;
}

const missingTeamSlug = TeamSlug.TeamSlug.make(
  "confect-platform-test-missing-team",
);
const missingProjectSlug = ProjectSlug.ProjectSlug.make(
  "confect-platform-test-missing-project",
);
const missingReference = DeploymentReference.DeploymentReference.make(
  "confect-platform-test-missing",
);
const malformedReference =
  DeploymentReference.DeploymentReference.make("Bad Ref!");
const customDomain = {
  requestDestination: "convexCloud",
  domain: "confect-platform-test.example.com",
} as const;
const customRole = { name: "confect-platform-test", statements: [] };
const missingCustomRoleId = CustomRoleId.CustomRoleId.make(999_999_999);
const sixTags = ["a", "b", "c", "d", "e", "f"];
const pastExpiry = 1000;

const credentialCases: ReadonlyArray<Case> = [
  {
    operation: "getTokenDetails",
    code: "AccessTokenInvalid",
    when: "the token can't be decoded",
    run: ({ withUndecodableToken }) => withUndecodableToken.getTokenDetails,
  },
  {
    operation: "getTokenDetails",
    code: "MissingAccessToken",
    when: "the token is empty",
    run: ({ withEmptyToken }) => withEmptyToken.getTokenDetails,
  },
  {
    operation: "getDeployment",
    code: "UnexpectedAuthHeaderFormat",
    when: "the credential is a deploy key",
    run: ({ withDeployKey, production }) =>
      withDeployKey.getDeployment(production.name),
  },
  {
    operation: "getTokenDetails",
    code: "NotOAuthTeamToken",
    when: "the credential is a preview deploy key",
    run: ({ withPreviewDeployKey }) => withPreviewDeployKey.getTokenDetails,
  },
  {
    operation: "listTeamAccessTokens",
    code: "NotAllowed",
    when: "the credential is a team access token",
    run: ({ client, teamId }) => client.listTeamAccessTokens(teamId),
  },
  {
    operation: "listTeamMembers",
    code: "NotAllowed",
    when: "the credential is a team access token",
    run: ({ client, teamId }) => client.listTeamMembers(teamId),
  },
  {
    operation: "listDeploymentClasses",
    code: "ServiceAccountCannotManageTeam",
    when: "the credential is a team access token",
    run: ({ client, teamId }) => client.listDeploymentClasses(teamId),
  },
  {
    operation: "updateTeamMemberRole",
    code: "NotAllowed",
    when: "the credential is a team access token",
    run: ({ client, teamId }) =>
      client.updateTeamMemberRole(teamId, {
        memberId: MemberId.MemberId.make(999_999_999),
        role: "developer",
      }),
  },
  {
    operation: "listPendingTeamInvites",
    code: "NotAllowed",
    when: "the credential is a team access token",
    run: ({ client, teamId }) => client.listPendingTeamInvites(teamId),
  },
  {
    operation: "listPersonalAccessTokens",
    code: "NotAllowed",
    when: "the credential is a team access token",
    run: ({ client }) => client.listPersonalAccessTokens(),
  },
];

const missingTeamCases: ReadonlyArray<Case> = Array.map(
  [
    [
      "createProject",
      ({ client }) =>
        client.createProject(Sandbox.missingTeamId, {
          projectName: Sandbox.projectName("missing-team"),
        }),
    ],
    [
      "listProjects",
      ({ client }) => client.listProjects(Sandbox.unreachableTeamId),
    ],
    [
      "listProjectTags",
      ({ client }) => client.listProjectTags(Sandbox.unreachableTeamId),
    ],
    [
      "getProjectDeploymentBySlug",
      ({ client }) =>
        client.getProjectDeploymentBySlug(missingTeamSlug, missingProjectSlug, {
          defaultProd: true,
        }),
    ],
    [
      "listDeletedProjects",
      ({ client }) => client.listDeletedProjects(Sandbox.unreachableTeamId),
    ],
    [
      "getProjectBySlug",
      ({ client }) =>
        client.getProjectBySlug(missingTeamSlug, missingProjectSlug),
    ],
    [
      "listDeploymentClasses",
      ({ client }) => client.listDeploymentClasses(Sandbox.unreachableTeamId),
    ],
    [
      "listDeploymentRegions",
      ({ client }) => client.listDeploymentRegions(Sandbox.unreachableTeamId),
    ],
    [
      "listTeamDeployments",
      ({ client }) => client.listTeamDeployments(Sandbox.unreachableTeamId),
    ],
    [
      "listLocalTeamDeployments",
      ({ client }) =>
        client.listLocalTeamDeployments(Sandbox.unreachableTeamId),
    ],
    [
      "listTeamAccessTokens",
      ({ client }) => client.listTeamAccessTokens(Sandbox.unreachableTeamId),
    ],
    [
      "listTeamMembers",
      ({ client }) => client.listTeamMembers(Sandbox.unreachableTeamId),
    ],
    [
      "listAuditLogEvents",
      ({ client, auditRange }) =>
        client.listAuditLogEvents(Sandbox.unreachableTeamId, auditRange),
    ],
    [
      "listPendingTeamInvites",
      ({ client }) => client.listPendingTeamInvites(Sandbox.unreachableTeamId),
    ],
    [
      "createCustomRole",
      ({ client }) =>
        client.createCustomRole(Sandbox.missingTeamId, customRole),
    ],
    [
      "listCustomRoles",
      ({ client }) => client.listCustomRoles(Sandbox.unreachableTeamId),
    ],
    [
      "updateCustomRole",
      ({ client }) =>
        client.updateCustomRole(Sandbox.missingTeamId, {
          ...customRole,
          id: missingCustomRoleId,
        }),
    ],
    [
      "deleteCustomRole",
      ({ client }) =>
        client.deleteCustomRole(Sandbox.missingTeamId, {
          id: missingCustomRoleId,
        }),
    ],
  ] satisfies ReadonlyArray<[string, Case["run"]]>,
  ([operation, run]) => ({
    operation,
    code: "TeamNotFound",
    when: "the token can't reach the team",
    run,
  }),
);

const missingProjectCases: ReadonlyArray<Case> = Array.map(
  [
    ["getProject", ({ client }) => client.getProject(Sandbox.missingProjectId)],
    [
      "updateProject",
      ({ client }) =>
        client.updateProject(Sandbox.missingProjectId, { tags: [] }),
    ],
    [
      "listDeployments",
      ({ client }) => client.listDeployments(Sandbox.missingProjectId),
    ],
    [
      "getProjectDeployment",
      ({ client }) =>
        client.getProjectDeployment(Sandbox.missingProjectId, {
          defaultProd: true,
        }),
    ],
    [
      "getProjectDeploymentBySlug",
      ({ client, teamId }) =>
        client.getProjectDeploymentBySlug(teamId, missingProjectSlug, {
          defaultProd: true,
        }),
    ],
    [
      "deleteProject",
      ({ client }) => client.deleteProject(Sandbox.missingProjectId),
    ],
    [
      "recoverProject",
      ({ client, teamId }) =>
        client.recoverProject(teamId, Sandbox.missingProjectId),
    ],
    [
      "getProjectBySlug",
      ({ client, teamId }) =>
        client.getProjectBySlug(teamId, missingProjectSlug),
    ],
    [
      "createDeployment",
      ({ client }) =>
        client.createDeployment(Sandbox.missingProjectId, { type: "dev" }),
    ],
    [
      "transferDeployment",
      ({ client, production }) =>
        client.transferDeployment(production.name, {
          destinationProjectId: Sandbox.missingProjectId,
        }),
    ],
    [
      "createPreviewDeployKey",
      ({ client }) =>
        client.createPreviewDeployKey(Sandbox.missingProjectId, {
          name: "confect-platform-test",
        }),
    ],
    [
      "listPreviewDeployKeys",
      ({ client }) => client.listPreviewDeployKeys(Sandbox.missingProjectId),
    ],
    [
      "deletePreviewDeployKey",
      ({ client }) =>
        client.deletePreviewDeployKey(Sandbox.missingProjectId, {
          id: "missing",
        }),
    ],
    [
      "listDefaultEnvironmentVariables",
      ({ client }) =>
        client.listDefaultEnvironmentVariables(Sandbox.missingProjectId),
    ],
    [
      "updateDefaultEnvironmentVariables",
      ({ client }) =>
        client.updateDefaultEnvironmentVariables(Sandbox.missingProjectId, {}),
    ],
  ] satisfies ReadonlyArray<[string, Case["run"]]>,
  ([operation, run]) => ({
    operation,
    code: "ProjectNotFound",
    when: "no project has the ID or slug",
    run,
  }),
);

const byDeploymentName = (
  name: typeof Sandbox.missingDeploymentName,
  fixture: Fixture["Service"],
) =>
  [
    ["deleteDeployment", fixture.client.deleteDeployment(name)],
    ["getDeployment", fixture.client.getDeployment(name)],
    ["updateDeployment", fixture.client.updateDeployment(name, {})],
    [
      "transferDeployment",
      fixture.client.transferDeployment(name, {
        destinationProjectId: fixture.project.id,
      }),
    ],
    [
      "mintAiGatewayJwt",
      fixture.client.mintAiGatewayJwt(name, { attribution: {} }),
    ],
    [
      "createDeployKey",
      fixture.client.createDeployKey(name, { name: "confect-platform-test" }),
    ],
    ["listDeployKeys", fixture.client.listDeployKeys(name)],
    [
      "deleteDeployKey",
      fixture.client.deleteDeployKey(name, { id: "missing" }),
    ],
    [
      "createCustomDomain",
      fixture.client.createCustomDomain(name, customDomain),
    ],
    [
      "deleteCustomDomain",
      fixture.client.deleteCustomDomain(name, customDomain),
    ],
    ["listCustomDomains", fixture.client.listCustomDomains(name)],
  ] satisfies ReadonlyArray<
    [string, Effect.Effect<unknown, PlatformError.PlatformError>]
  >;

const deploymentNameOperations = [
  "deleteDeployment",
  "getDeployment",
  "updateDeployment",
  "transferDeployment",
  "mintAiGatewayJwt",
  "createDeployKey",
  "listDeployKeys",
  "deleteDeployKey",
  "createCustomDomain",
  "deleteCustomDomain",
  "listCustomDomains",
];

const deploymentNameCases: ReadonlyArray<Case> = Array.flatMap(
  deploymentNameOperations,
  (operation, index) => [
    {
      operation,
      code: "DeploymentNotFound",
      when: "no deployment has the name",
      run: (fixture) =>
        byDeploymentName(Sandbox.missingDeploymentName, fixture)[index][1],
    },
    {
      operation,
      code: "InvalidDeploymentName",
      when: "the name can't be parsed",
      run: (fixture) =>
        byDeploymentName(Sandbox.malformedDeploymentName, fixture)[index][1],
    },
  ],
);

const resourceCases: ReadonlyArray<Case> = [
  {
    operation: "createProject",
    code: "InvalidSlug",
    when: "the name makes a slug longer than 64 characters",
    run: ({ client, teamId }) =>
      client.createProject(teamId, {
        projectName: Sandbox.projectName(String.repeat(100)("x")),
      }),
  },
  {
    operation: "createProject",
    code: "InvalidProjectTag",
    when: "a tag has a space",
    run: ({ client, teamId }) =>
      client.createProject(teamId, {
        projectName: Sandbox.projectName("bad-tag"),
        tags: ["Bad Tag!"],
      }),
  },
  {
    operation: "createProject",
    code: "TooManyProjectTags",
    when: "there are six tags",
    run: ({ client, teamId }) =>
      client.createProject(teamId, {
        projectName: Sandbox.projectName("six-tags"),
        tags: sixTags,
      }),
  },
  {
    operation: "createProject",
    code: "InvalidDeploymentClass",
    when: "the class doesn't exist",
    run: ({ client, teamId }) =>
      client.createProject(teamId, {
        projectName: Sandbox.projectName("bad-class"),
        deploymentType: "prod",
        deploymentClass: "nope",
      }),
  },
  {
    operation: "updateProject",
    code: "InvalidProjectName",
    when: "the name is empty",
    run: ({ client, project }) =>
      client.updateProject(project.id, { name: "" }),
  },
  {
    operation: "updateProject",
    code: "InvalidSlug",
    when: "the slug has a space",
    run: ({ client, project }) =>
      client.updateProject(project.id, { slug: "Bad Slug!" }),
  },
  {
    operation: "updateProject",
    code: "SlugAlreadyTaken",
    when: "another project has the slug",
    run: ({ client, project, otherProject }) =>
      client.updateProject(otherProject.id, { slug: project.slug }),
  },
  {
    operation: "updateProject",
    code: "InvalidProjectTag",
    when: "a tag has a space",
    run: ({ client, project }) =>
      client.updateProject(project.id, { tags: ["Bad Tag!"] }),
  },
  {
    operation: "updateProject",
    code: "TooManyProjectTags",
    when: "there are six tags",
    run: ({ client, project }) =>
      client.updateProject(project.id, { tags: sixTags }),
  },
  {
    operation: "listProjects",
    code: "InvalidCursor",
    when: "the cursor is not Convex's",
    run: ({ client, teamId }) =>
      client.listProjects(teamId, { cursor: "garbage" }),
  },
  {
    operation: "listProjects",
    code: "InvalidPaginationLimit",
    when: "the limit is above 100",
    run: ({ client, teamId }) =>
      client.listProjects(teamId, { limit: 100_000 }),
  },
  {
    operation: "listProjectTags",
    code: "InvalidCursor",
    when: "the cursor is not Convex's",
    run: ({ client, teamId }) =>
      client.listProjectTags(teamId, { cursor: "garbage" }),
  },
  {
    operation: "listProjectTags",
    code: "InvalidPaginationLimit",
    when: "the limit is above 100",
    run: ({ client, teamId }) =>
      client.listProjectTags(teamId, { limit: 100_000 }),
  },
  {
    operation: "listDeletedProjects",
    code: "InvalidCursor",
    when: "the cursor is not Convex's",
    run: ({ client, teamId }) =>
      client.listDeletedProjects(teamId, { cursor: "garbage" }),
  },
  {
    operation: "listDeletedProjects",
    code: "InvalidPaginationLimit",
    when: "the limit is above 100",
    run: ({ client, teamId }) =>
      client.listDeletedProjects(teamId, { limit: 100_000 }),
  },
  {
    operation: "listTeamDeployments",
    code: "InvalidCursor",
    when: "the cursor is not Convex's",
    run: ({ client, teamId }) =>
      client.listTeamDeployments(teamId, { cursor: "garbage" }),
  },
  {
    operation: "listTeamAccessTokens",
    code: "InvalidCursor",
    when: "the cursor is not Convex's",
    run: ({ client, teamId }) =>
      client.listTeamAccessTokens(teamId, { cursor: "garbage" }),
  },
  {
    operation: "getProjectDeployment",
    code: "DeploymentNotFound",
    when: "no deployment has the reference",
    run: ({ client, project }) =>
      client.getProjectDeployment(project.id, { reference: missingReference }),
  },
  {
    operation: "getProjectDeploymentBySlug",
    code: "DeploymentNotFound",
    when: "no deployment has the reference",
    run: ({ client, teamId, project }) =>
      client.getProjectDeploymentBySlug(teamId, project.slug, {
        reference: missingReference,
      }),
  },
  {
    operation: "createDeployment",
    code: "DeploymentAlreadyExists",
    when: "the project has a default production deployment",
    run: ({ client, project }) =>
      client.createDeployment(project.id, { type: "prod" }),
  },
  {
    operation: "createDeployment",
    code: "DeploymentReferenceAlreadyExists",
    when: "another deployment has the reference",
    run: ({ client, project, staging }) =>
      client.createDeployment(project.id, { type: "prod", reference: staging }),
  },
  {
    operation: "createDeployment",
    code: "InvalidDeploymentReference",
    when: "the reference has a space",
    run: ({ client, project }) =>
      client.createDeployment(project.id, {
        type: "prod",
        reference: malformedReference,
      }),
  },
  {
    operation: "createDeployment",
    code: "InvalidDeploymentClass",
    when: "the class doesn't exist",
    run: ({ client, project }) =>
      client.createDeployment(project.id, {
        type: "prod",
        reference: missingReference,
        class: "nope",
      }),
  },
  {
    operation: "createDeployment",
    code: "InvalidExpiresAt",
    when: "the expiration is in the past",
    run: ({ client, project }) =>
      client.createDeployment(project.id, {
        type: "preview",
        reference: missingReference,
        expiresAt: pastExpiry,
      }),
  },
  {
    operation: "updateDeployment",
    code: "DeploymentReferenceAlreadyExists",
    when: "another deployment has the reference",
    run: ({ client, production, staging }) =>
      client.updateDeployment(production.name, { reference: staging }),
  },
  {
    operation: "updateDeployment",
    code: "InvalidDeploymentReference",
    when: "the reference has a space",
    run: ({ client, production }) =>
      client.updateDeployment(production.name, {
        reference: malformedReference,
      }),
  },
  {
    operation: "updateDeployment",
    code: "InvalidDeploymentClass",
    when: "the class doesn't exist",
    run: ({ client, production }) =>
      client.updateDeployment(production.name, { class: "nope" }),
  },
  {
    operation: "updateDeployment",
    code: "InvalidExpiresAt",
    when: "a production deployment gets an expiration",
    run: ({ client, production, tomorrow }) =>
      client.updateDeployment(production.name, { expiresAt: tomorrow }),
  },
  {
    operation: "updateDeployment",
    code: "InvalidIsDefault",
    when: "a deployment becomes a default preview deployment",
    run: ({ client, production }) =>
      client.updateDeployment(production.name, {
        deploymentType: "preview",
        isDefault: true,
      }),
  },
  {
    operation: "updateDeployment",
    code: "IsDefaultRequired",
    when: "a default deployment changes type without isDefault",
    run: ({ client, production }) =>
      client.updateDeployment(production.name, { deploymentType: "dev" }),
  },
  {
    operation: "mintAiGatewayJwt",
    code: "NotALocalDeployment",
    when: "the deployment is a cloud deployment",
    run: ({ client, production }) =>
      client.mintAiGatewayJwt(production.name, { attribution: {} }),
  },
  {
    operation: "createDeployKey",
    code: "InvalidAllowedOperations",
    when: "allowedActions is empty",
    run: ({ client, production }) =>
      client.createDeployKey(production.name, {
        name: "confect-platform-test",
        allowedActions: [],
      }),
  },
  {
    operation: "deleteDeployKey",
    code: "DeployKeyNotFound",
    when: "no deploy key has the ID",
    run: ({ client, production }) =>
      client.deleteDeployKey(production.name, { id: "missing" }),
  },
  {
    operation: "createPreviewDeployKey",
    code: "InvalidExpiresAt",
    when: "the expiration is in the past",
    run: ({ client, project }) =>
      client.createPreviewDeployKey(project.id, {
        name: "confect-platform-test",
        expiresAt: pastExpiry,
      }),
  },
  {
    operation: "deletePreviewDeployKey",
    code: "PreviewDeployKeyNotFound",
    when: "no preview deploy key has the ID",
    run: ({ client, project }) =>
      client.deletePreviewDeployKey(project.id, { id: "missing" }),
  },
  {
    operation: "updateDefaultEnvironmentVariables",
    code: "EnvironmentVariableNameInvalid",
    when: "a name has a space",
    run: ({ client, project }) =>
      client.updateDefaultEnvironmentVariables(project.id, {
        "bad name!": { prod: "value" },
      }),
  },
  {
    operation: "updateDefaultEnvironmentVariables",
    code: "EnvironmentVariableValueTooLarge",
    when: "a value is 70000 bytes",
    run: ({ client, project }) =>
      client.updateDefaultEnvironmentVariables(project.id, {
        LARGE: { prod: String.repeat(70_000)("v") },
      }),
  },
];

const freePlanCases: ReadonlyArray<Case> = [
  {
    operation: "listCustomDomains",
    code: "VanityDomainsDisabled",
    when: "the team is on the free plan",
    run: ({ client, production }) => client.listCustomDomains(production.name),
  },
  {
    operation: "createCustomDomain",
    code: "VanityDomainsDisabled",
    when: "the team is on the free plan",
    run: ({ client, production }) =>
      client.createCustomDomain(production.name, customDomain),
  },
  {
    operation: "listCustomRoles",
    code: "CustomRolesNotEnabled",
    when: "the team is on the free plan",
    run: ({ client, teamId }) => client.listCustomRoles(teamId),
  },
  {
    operation: "createCustomRole",
    code: "CustomRolesNotEnabled",
    when: "the team is on the free plan",
    run: ({ client, teamId }) => client.createCustomRole(teamId, customRole),
  },
  {
    operation: "updateCustomRole",
    code: "CustomRolesNotEnabled",
    when: "the team is on the free plan",
    run: ({ client, teamId }) =>
      client.updateCustomRole(teamId, {
        ...customRole,
        id: missingCustomRoleId,
      }),
  },
  {
    operation: "deleteCustomRole",
    code: "CustomRolesNotEnabled",
    when: "the team is on the free plan",
    run: ({ client, teamId }) =>
      client.deleteCustomRole(teamId, { id: missingCustomRoleId }),
  },
  {
    operation: "listAuditLogEvents",
    code: "AuditLogsDisabled",
    when: "the team is on the free plan",
    run: ({ client, teamId, auditRange }) =>
      client.listAuditLogEvents(teamId, auditRange),
  },
];

layer(FixtureLayer, { timeout: "2 minutes", excludeTestServices: true })(
  "ManagementClient",
  (it) => {
    it.effect.each([
      ...credentialCases,
      ...missingTeamCases,
      ...missingProjectCases,
      ...deploymentNameCases,
      ...resourceCases,
      ...freePlanCases,
    ])("fails $operation with $code when $when", ({ operation, code, run }) =>
      Effect.gen(function* () {
        const fixture = yield* Fixture;
        yield* run(fixture).pipe(Sandbox.failsWith(operation, code));
      }),
    );

    it.effect(
      "fails createTeamAccessToken with the error Convex documents, without a body",
      () =>
        Effect.gen(function* () {
          const { client } = yield* Fixture;
          const error = yield* client
            .createTeamAccessToken(Sandbox.missingTeamId)
            .pipe(Effect.flip);
          expect(error).toMatchObject({
            _tag: "TeamAccessTokenForbidden",
            status: 403,
            code: "NotAllowed",
          });
        }),
    );

    it.effect("names every code of the operations that succeed", () =>
      Effect.gen(function* () {
        const { client, teamId, project, production } = yield* Fixture;
        yield* client.listProjects(teamId).pipe(Sandbox.named("listProjects"));
        yield* client
          .listDeployments(project.id)
          .pipe(Sandbox.named("listDeployments"));
        yield* client
          .listDeployKeys(production.name)
          .pipe(Sandbox.named("listDeployKeys"));
        yield* client
          .listPreviewDeployKeys(project.id)
          .pipe(Sandbox.named("listPreviewDeployKeys"));
        yield* client
          .listDefaultEnvironmentVariables(project.id)
          .pipe(Sandbox.named("listDefaultEnvironmentVariables"));
        yield* client
          .listDeploymentRegions(teamId)
          .pipe(Sandbox.named("listDeploymentRegions"));
        yield* client
          .deleteCustomDomain(production.name, customDomain)
          .pipe(Sandbox.named("deleteCustomDomain"));
      }),
    );
  },
);
