---
"@confect/cli": minor
---

Add `confect build --target bundle` to save an artifact offline and `confect deploy` to deploy from source or a saved `--artifact` file. Set `CONFECT_DEPLOY_URL` and `CONFECT_DEPLOY_KEY` together for an existing deployment. The optional `--url` must match `CONFECT_DEPLOY_URL` exactly and never overrides it.

The artifact contains server code and source maps. Limit read access to you and your deployment job. Avoid shared folders and public web directories.
