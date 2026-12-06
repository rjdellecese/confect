import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";
const c = new ConvexHttpClient("http://127.0.0.1:3310");
for (const n of ["a", "b", "c"])
  console.log("action:", await c.action(anyApi.outbox.publish, { name: n }));
console.log("query: ", await c.query(anyApi.outbox.peek, { name: "q" }));
