import * as HttpRouter from "@confect/server/HttpRouter";
import http from "../confect/http.js";

/**
 * HTTP router that registers the application's HTTP routes with Convex.
 *
 * @category Configuration
 */
export default HttpRouter.forComponent(http);
