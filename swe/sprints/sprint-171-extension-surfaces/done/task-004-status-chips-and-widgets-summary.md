# Task 004 summary — status chips and widget blocks

Built: `agent-ui/surface-model.ts` (pure chip/overflow/one-line/line-cut helpers, tested), `useAgentUiStatus`/`useAgentUiWidgets` (+ `selectAgentUiStatus`/`selectAgentUiWidgets`) in `agent-ui-store.ts` over the SDK selectors, content-cached; `StatusBar` chips (`.chip` in the module css); `features/chat/ExtensionWidgets.tsx` + css wired in `ChatPanel.tsx` (above composer after `TodoPanel`, below composer). Header note replaced. `packages/workbench/AGENTS.md` updated.

Commands: `npx vitest run src/features/agent-ui` (pass, incl. new surface-model and store stability tests); oxlint/oxfmt on changed files clean.

Acceptance: hook/helper tests done. TODO(verify): browser `#ui status|status:clear|widget|widget:below|widget:long|widget:clear`, session switch, reconnect (orchestrator, live).
