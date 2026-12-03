import defaultChangelog from "@changesets/cli/changelog";
import * as Array from "effect/Array";

const changelog: typeof defaultChangelog = {
  ...defaultChangelog,
  getDependencyReleaseLine: (_changesets, dependenciesUpdated) =>
    dependenciesUpdated.length === 0
      ? ""
      : Array.join(
          [
            "- Updated dependencies",
            ...Array.map(
              dependenciesUpdated,
              (dependency) => `  - ${dependency.name}@${dependency.newVersion}`,
            ),
          ],
          "\n",
        ),
};

export default changelog;
