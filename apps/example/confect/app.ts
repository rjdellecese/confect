import { defineApp } from "convex/server";
import workpool from "@convex-dev/workpool/convex.config";

const convexApp = defineApp();
convexApp.use(workpool, { name: "workpool" });

export default convexApp;
