---
"@confect/platform": minor
---

Add the `DeploymentType` and `RegionName` modules to `@confect/platform`. Each exports a schema and a type of the same name for the values `createDeployment` accepts as `type` and `region`, so you can validate one read from configuration, such as `Config.schema(RegionName.RegionName, "CONVEX_REGION")`.
