# Alchemy bindings in Confect functions (prototype)

Shows that a Confect backend can use Alchemy bindings with no change to
Confect's core packages or to `@alchemy.run/convex`.

- `confect/greeter.ts` is an ordinary Effect layer whose constructor yields an
  Alchemy resource output and reads `Config`.
- `alchemy.run.ts` passes that layer to `Convex.Functions({ functions })`.
  Alchemy runs the constructor at deploy and sets what it bound as deployment
  environment variables.
- `src/AlchemyBindings.ts` is the piece a `@confect/alchemy` package would
  export: a Confect middleware implementation that builds the same layer once
  per isolate against Alchemy's runtime context and provides its service to
  handlers.

## Calling Confect functions from an Alchemy host

`host.ts` stands in for a deployed Worker or Lambda and calls the backend with
Confect refs in two ways:

- `src/AlchemyCallers.ts` adapts Alchemy's `RunQuery`, `RunMutation` and
  `RunAction` clients to Confect refs. Those clients use Convex's plain `json`
  format, so a `bigint` or bytes result does not survive.
- `AlchemyCallers.httpClient` takes only the URL from Alchemy's `Connect`
  binding and calls through `@confect/js`, which keeps every Convex value.

## Run it

```sh
pnpm build
docker run -d --name confect-proto-backend -p 3310:3210 -p 3311:3211 \
  -e INSTANCE_NAME=confect-proto \
  -e INSTANCE_SECRET=4361726c4d6172784361726c4d6172784361726c4d6172784361726c4d617278 \
  ghcr.io/convex/convex-backend:latest
cd tools/alchemy-bindings-prototype
pnpm confect codegen
BACKEND_URL=http://127.0.0.1:3310 \
  BACKEND_ADMIN_KEY="$(docker exec confect-proto-backend ./generate_admin_key.sh | tail -1)" \
  GREETING=Howdy pnpm alchemy deploy --yes
node call.mjs
Backend_url=http://127.0.0.1:3310 bun host.ts
```
