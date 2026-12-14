import { defineComponent } from "convex/server";
import archive from "../../archive/convex/convex.config";

const ledger = defineComponent("ledger");
ledger.use(archive, { name: "history", httpPrefix: "/archive" });

export default ledger;
