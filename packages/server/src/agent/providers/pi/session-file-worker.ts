import { parentPort } from "node:worker_threads";

import { answerSessionFileRequest, type SessionFileRequest } from "./session-file-protocol.js";

/**
 * The worker thread of `SessionFileReader` (features/daemon-performance.md § C1): parses Pi's
 * session files off the daemon's event loop. Started with `new Worker`; in the single binary this
 * file is an extra entry of `scripts/build-binary.mjs`.
 */
const port = parentPort;
if (!port) throw new Error("the session file worker must run as a worker thread");
port.on("message", (request: SessionFileRequest) => {
  void answerSessionFileRequest(request).then((response) => port.postMessage(response, []));
});
