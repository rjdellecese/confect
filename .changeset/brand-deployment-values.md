---
"@confect/compiler": major
"@confect/bundle": major
"@confect/deploy": minor
"@confect/alchemy": major
"@confect/platform": major
---

Distinguish deployment IDs, origins, artifact digests, and configuration revisions in TypeScript without changing the v1 artifact bytes or the values stored by Alchemy.

### Breaking Changes

- `Source` and `Project` distinguish file paths, logical module paths, directories, and names. Decode source records with the corresponding `Source` schema.
- `Artifact.Contents` and `Artifact.Diff` distinguish definition, module, and mounted component paths. Use `Artifact.EncodedContents` for unchecked wire data and `Artifact.decode` to verify a saved artifact.
- `Deployment.Commit`, `Deployment.Evaluation`, and Alchemy `Receipt` share `Artifact.Digest`. Alchemy `Properties` and `Receipt` also distinguish `DeploymentIdentifier`, `Deployment.Origin`, and `ConfigurationRevision`. The `Functions` declaration still accepts plain values and Alchemy outputs.
- Platform clients distinguish project, team, and deploy key names, data sync cursors, and timestamps. Pass response fields directly, or use the corresponding schema for a value you supply.

**Before:**

```ts
client.createProject(teamId, { projectName: "Billing" });
```

**After:**

```ts
import { ProjectName } from "@confect/platform";

client.createProject(teamId, {
  projectName: ProjectName.ProjectName.make("Billing"),
});
```
