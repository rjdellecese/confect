# Run Effect UI integration tests

Use Node 24, as pinned in the root `.node-version`. The shared fixture includes
Node actions, which the local Convex backend cannot deploy under Node 26.
From the repository root, run:

```sh
pnpm build
pnpm test:ui:local-backend
```

The suite drives `PaginatedQuery` page queries through Effect UI's query cache
and the public `WebSocketClient.layer`, against a real local Convex backend
from the private
[`confect-local-backend` harness](../../../../tools/local-backend/README.md).
It checks what a stand-in server cannot: how pages keep their ranges, split, and
reject cursors with Convex's own cursors. The fixture's `groups/pagination`
functions page through the `pagedItems` table.

The Command tests hold outgoing mutations on the WebSocket to check predictions
before the server can reply. They exercise overlapping pages, concurrent
mutations, rejection, and confirmation without an underlying data change.

The backend uses ports 3210 and 3211. Run this suite separately from the other
local-backend suites and the example app. The Packages CI workflow runs the
local-backend suites in sequence.

The root `etest.local-backend.config.ts` discovers these integration tests. The ordinary
`@confect/ui` test project uses a stand-in client and does not start a backend.
