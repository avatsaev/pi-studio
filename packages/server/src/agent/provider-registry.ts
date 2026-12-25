import type { ProviderDefinition } from "@av-pi-studio/protocol";

import type { PersistedConfig } from "../config/daemon-config.js";
import { CONTEXT_SETTINGS_ENV } from "../context/context-settings-state.js";
import { PYTHON_ENV } from "../python/python-path.js";
import type { AgentClient } from "./provider-contract.js";
import { FIGURES_DIR_ENV } from "./figure-store.js";
import { PROVIDER_MANIFEST } from "./manifest.js";
import { resolvePiAgentDir, piHomeEnv } from "./pi-home.js";
import { SHAKE_DIR_ENV } from "./shake-store.js";
import { MockAgentClient } from "./providers/mock/mock-provider.js";
import { PiAgentClient } from "./providers/pi/agent.js";
import type { PiTransportFactory } from "./providers/pi/rpc-transport.js";
import type { SessionFileReader } from "./providers/pi/session-file-reader.js";

/** Re-exported for the existing import surface (`provider-registry.test.ts`'s path-parity tests,
 *  and any other in-tree consumer) — the implementation lives in `./pi-home.js` (moved, not
 *  copied), which `extensions-state.ts` and the CLI's `extensions list --local` also import
 *  directly, without pulling in the provider runtime this module carries. */
export { resolvePiAgentDir };

/** Provider client-factory registry (features/agent-providers.md § Registration surface;
 *  config.md § Provider override). */

export interface ProviderClientDeps {
  logger?: Pick<Console, "info" | "warn" | "error">;
  /** Injected for tests. */
  transportFactory?: PiTransportFactory;
  binaryResolver?: (bin: string, env?: Record<string, string | undefined>) => boolean;
  /** The daemon's reader of Pi's session files (one worker thread for every Pi client). */
  sessionFiles?: SessionFileReader;
  /** Extension files loaded into every Pi session with `-e` (`builtinExtensionPaths()`); none by default. */
  builtinExtensions?: readonly string[];
  /** Value of `PI_STUDIO_FIGURES_DIR` for every Pi process (`figuresDir(home)`); unset when absent. */
  figuresDir?: string;
  /** Value of `PI_STUDIO_SHAKE_DIR` for every Pi process (`shakeDir(home)`; the extension adds the agent's id); unset when absent. */
  shakeDir?: string;
  /** Value of `PI_STUDIO_CONTEXT_SETTINGS` for every Pi process (`contextSettingsPath(home)`); unset when absent. */
  contextSettingsPath?: string;
  /** Value of `PI_STUDIO_PYTHON` for every Pi process (`managedPythonPath(home)`), set whether or not the environment
   *  exists yet (managed-python.md P5); unset when absent. */
  pythonPath?: string;
  /**
   * Reads the enabled stdio MCP entries of the daemon's `<agentDir>/mcp.json` for the idle reaper's
   * child check (mcp-servers.md § Reaper, D16/D26); none by default. Passed through to the Pi
   * client structurally — `agent/` never imports `mcp/`.
   */
  enabledStdioEntries?: () => Promise<
    readonly { name: string; command: string; args: readonly string[] }[]
  >;
}

export type ProviderClientFactory = (deps?: ProviderClientDeps) => AgentClient;

/** Built-in provider factories, invoked with `(logger, runtimeSettings, options)`-style deps. */
export const PROVIDER_CLIENT_FACTORIES: Record<string, ProviderClientFactory> = {
  pi: (deps) =>
    new PiAgentClient({
      transportFactory: deps?.transportFactory,
      binaryResolver: deps?.binaryResolver,
      logger: deps?.logger,
      sessionFiles: deps?.sessionFiles,
      enabledStdioEntries: deps?.enabledStdioEntries,
    }),
  mock: () => new MockAgentClient(),
};

/**
 * Resolve a usable `AgentClient` for `providerId` (`pi` or `mock`). `agents.providers.pi` applies
 * its `command` and `env`. Building a client does **not** spawn Pi.
 */
export function resolveProviderClient(
  providerId: string,
  config: PersistedConfig,
  deps?: ProviderClientDeps,
): AgentClient {
  if (providerId === "mock") return new MockAgentClient();
  if (providerId !== "pi") throw new Error(`unknown provider: ${providerId}`);
  const override = config.agents.providers.pi;
  return new PiAgentClient({
    command: override?.command,
    env: {
      ...piHomeEnv(config),
      ...override?.env,
      ...(deps?.figuresDir ? { [FIGURES_DIR_ENV]: deps.figuresDir } : {}),
      ...(deps?.shakeDir ? { [SHAKE_DIR_ENV]: deps.shakeDir } : {}),
      ...(deps?.contextSettingsPath ? { [CONTEXT_SETTINGS_ENV]: deps.contextSettingsPath } : {}),
      ...(deps?.pythonPath ? { [PYTHON_ENV]: deps.pythonPath } : {}),
    },
    transportFactory: deps?.transportFactory,
    binaryResolver: deps?.binaryResolver,
    logger: deps?.logger,
    sessionFiles: deps?.sessionFiles,
    builtinExtensions: deps?.builtinExtensions,
    enabledStdioEntries: deps?.enabledStdioEntries,
  });
}

/** Holds the visible provider metadata (the manifest). Never spawns the Pi process. */
export class ProviderRegistry {
  private readonly metadata: Record<string, ProviderDefinition>;

  constructor(manifest: Record<string, ProviderDefinition> = PROVIDER_MANIFEST) {
    this.metadata = { ...manifest };
  }

  getMetadata(providerId: string): ProviderDefinition | undefined {
    return this.metadata[providerId];
  }

  listMetadata(): ProviderDefinition[] {
    return Object.values(this.metadata);
  }
}
