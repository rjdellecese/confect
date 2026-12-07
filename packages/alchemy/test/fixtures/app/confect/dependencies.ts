import { Bindings } from "@confect/alchemy";
import { settings } from "./Settings";
import type { AppFunctions } from "./stack";

export default Bindings.runtime<typeof AppFunctions>()(settings);
