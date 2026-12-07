import * as Layer from "effect/Layer";
import { Greeting } from "./Greeting";

export default Layer.succeed(Greeting, "Howdy");
