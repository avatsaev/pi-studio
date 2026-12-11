/**
 * ChatPanel — the tab content mounted by `panel-registry.ts` for `kind: "chat"` tabs. Looks up
 * the session by `tab.data.sessionId`, keeps its timeline live via `useAgentStream`, and renders
 * the virtualized `Timeline` + `Composer` (POC_TO_APP_PLAN_UI.md §4.3/§4.4).
 */

import { useAgentStream } from "../../hooks/use-agent-stream.js";
import { useSessionStore } from "../../stores/session-store.js";
import type { Tab, ChatTabData } from "../../stores/tab-store.js";
import { Panel } from "@av-pi-studio/ui-library";
import { Timeline } from "./Timeline.js";
import { Composer } from "./Composer.js";
import { ExtensionWidgets } from "./ExtensionWidgets.js";
import { TodoPanel } from "./todos/TodoPanel.js";
import { TurnProgressBar } from "./TurnProgressBar.js";
import styles from "./ChatPanel.module.css";

export interface ChatPanelProps {
  tab: Tab;
  owningPaneId: string | null;
}

export function ChatPanel({ tab, owningPaneId }: ChatPanelProps) {
  // `panel-registry.ts` only ever mounts this component for `tab.kind === "chat"`, whose `data`
  // is always `ChatTabData` — narrowed here since `Tab["data"]` is a union at the type level.
  const { sessionId } = tab.data as ChatTabData;
  const session = useSessionStore((s) => s.sessions[sessionId]);

  useAgentStream(sessionId);

  if (!session) {
    return (
      <Panel>
        <div className={styles.empty}>Session not found.</div>
      </Panel>
    );
  }

  return (
    <Panel className={styles.panel} data-chat-session={session.id}>
      <TurnProgressBar running={session.status === "running"} />
      <Timeline session={session} owningPaneId={owningPaneId} workspaceCwd={tab.workspaceCwd} />
      <TodoPanel agentId={session.agentId} />
      <ExtensionWidgets agentId={session.agentId} placement="aboveEditor" />
      <Composer
        sessionId={session.id}
        workspaceCwd={tab.workspaceCwd}
        owningPaneId={owningPaneId}
      />
      <ExtensionWidgets agentId={session.agentId} placement="belowEditor" />
    </Panel>
  );
}
