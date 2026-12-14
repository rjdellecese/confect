import { defineApp } from "convex/server";
import ledger from "../component/convex/convex.config";
import audit from "../audit/convex.config";

const app = defineApp();
app.use(ledger, { name: "left", httpPrefix: "/first" });
app.use(ledger, { name: "right", httpPrefix: "/second" });
app.use(audit);

export default app;
