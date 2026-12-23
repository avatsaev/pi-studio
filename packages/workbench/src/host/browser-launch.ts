/**
 * The browser host's `launch`.
 *  - Developer switch (`devDirect`): connect to the page's same-origin `/daemon-ws` proxy. Without
 *    it there is no launch intent.
 *  - `#agent=<id>` is the agent deep link (swe/features/web-ui-agent-deep-link.md), re-read on
 *    `hashchange`; consuming it strips `agent=` from the fragment with `history.replaceState`.
 */

import { parseAgentDeepLink, stripAgentParam } from "../lib/agent-deep-link.js";
import { sameOriginDaemonUrl } from "./browser-connection.js";
import { type HostLaunch } from "./types.js";

export function createBrowserLaunch(options: { devDirect?: boolean } = {}): HostLaunch {
  return {
    initialConnect: () =>
      options.devDirect ? { url: sameOriginDaemonUrl(window.location), connect: true } : null,
    agentDeepLink: {
      current: () => parseAgentDeepLink(window.location.hash) ?? null,
      subscribe(listener) {
        const onHashChange = (): void => {
          const id = parseAgentDeepLink(window.location.hash);
          if (id) listener(id);
        };
        window.addEventListener("hashchange", onHashChange);
        return () => window.removeEventListener("hashchange", onHashChange);
      },
      consume() {
        window.history.replaceState(null, "", stripAgentParam(window.location.href));
      },
    },
  };
}
