import * as Layer from "effect/Layer";
import * as os from "node:os";
import { Platform } from "./Platform";

export default Layer.sync(Platform, () => os.platform());
