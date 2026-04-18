import app from "./app.js";
import { env } from "./config/env.js";
import { createLogger } from "./utils/logger.js";

const log = createLogger("server");

app.listen(env.port, () => {
  log.info(`multi-agent listening on http://127.0.0.1:${env.port}`);
});
