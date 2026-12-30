---
type: added
products: daemon, desktop
---

Pi Studio can now manage Pi's MCP servers in Settings → MCP Servers: list them with their connection status and tools, add or edit stdio and HTTP servers, paste a JSON configuration to import several at once, and remove a server with optional sign-out. Stored secrets never leave the daemon, running agents pick up changes without a restart, a server that needs OAuth sign-in shows the `/mcp login <name>` command to run in chat, and MCP tool calls in chat are titled `<server> › <tool>` with an MCP badge — calls a `codemode` script makes are nested under its card, live and after reopening the conversation.
