---
"@confect/cli": minor
---

Add `confect build --target bundle` to save an artifact offline and `confect deploy` to deploy from source or a saved `--artifact` file. Supply `--url` matching `CONFECT_DEPLOY_URL` and set `CONFECT_DEPLOY_KEY` for an existing deployment.

The artifact contains server code and source maps. Limit read access to you and your deployment job. Avoid shared folders and public web directories.
