import type { Command } from "commander";

import {
  ConfigUnreadableError,
  isUnprotectedBind,
  loadConfig,
  UNPROTECTED_BIND_CODE,
  unprotectedBindMessage,
} from "@av-pi-studio/server";

import { type CliContext, type GlobalOptions, EXIT_ERROR, EXIT_OK } from "./cli-core.js";
import { resolveHome } from "./client-id.js";
import { parseHost } from "./connection.js";
import {
  type DaemonRuntime,
  daemonStatus,
  daemonPaths,
  defaultDaemonRuntime,
  setDaemonPassword,
  stopDaemon,
  waitForDaemon,
} from "./daemon-control.js";

/**
 * Daemon command group + local spawn (features/cli.md § Command tree (daemon), § Behavior;
 * architecture/daemon-bootstrap.md).
 */

const STILL_RUNNING_MESSAGE = "the daemon did not exit in time; it is still running.";

/** Resolve the effective `$PI_STUDIO_HOME` for control operations. */
function resolveCtxHome(ctx: CliContext, opts: GlobalOptions): string {
  return ctx.connectOverrides?.home ?? opts.home ?? resolveHome();
}

function runtimeOf(ctx: CliContext): DaemonRuntime {
  return ctx.daemon ?? defaultDaemonRuntime();
}

/**
 * Run `run`; when it throws {@link ConfigUnreadableError} (a `config.json` that cannot be used),
 * report it and exit with an error: the message on stderr, or with `json` one
 * `{ up: false, host, port, error: "config_unreadable" }` line. Nothing has been spawned or
 * written at that point; every other error propagates.
 */
export async function reportingConfigErrors(
  ctx: CliContext,
  hostArg: string | undefined,
  json: boolean | undefined,
  run: () => number | Promise<number>,
): Promise<number> {
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof ConfigUnreadableError)) throw error;
    const { host, port } = parseHost(hostArg);
    if (json) ctx.sink.write(JSON.stringify({ up: false, host, port, error: error.code }));
    else ctx.sink.error(error.message);
    return EXIT_ERROR;
  }
}

/**
 * Ensure a local daemon is running (start it if not) and say where it listens. With
 * `startOpts.json` (only `daemon start|restart` pass it) it writes exactly one JSON line instead:
 * `{ up, started, host, port }`, `{ up: false, host, port, error: "not_healthy" }`,
 * `{ up: false, host, port, error: "unprotected_bind" }` (non-loopback host, no password) or
 * `{ up: false, host, port, error: "config_unreadable" }` (`config.json` damaged; nothing is spawned
 * and the message goes to stderr in text mode).
 */
export async function ensureLocalDaemon(
  ctx: CliContext,
  opts: GlobalOptions,
  startOpts: { sleep?: (ms: number) => Promise<void>; json?: boolean } = {},
): Promise<number> {
  return reportingConfigErrors(ctx, opts.host, startOpts.json === true, () =>
    startIfDown(ctx, opts, startOpts),
  );
}

async function startIfDown(
  ctx: CliContext,
  opts: GlobalOptions,
  startOpts: { sleep?: (ms: number) => Promise<void>; json?: boolean },
): Promise<number> {
  const json = startOpts.json === true;
  const runtime = runtimeOf(ctx);
  const home = resolveCtxHome(ctx, opts);
  const { host, port } = parseHost(opts.host);

  let started = false;
  if (await runtime.probe(host, port)) {
    if (!json) ctx.sink.write(`daemon already running at ${host}:${port}`);
  } else {
    // The daemon refuses this bind itself; checking first reports it instead of a health timeout.
    const config = loadConfig(daemonPaths(home).config);
    if (
      isUnprotectedBind(host, {
        configPassword: config.daemon.auth.password,
        envPassword: process.env.PI_STUDIO_PASSWORD,
      })
    ) {
      if (json) {
        ctx.sink.write(JSON.stringify({ up: false, host, port, error: UNPROTECTED_BIND_CODE }));
      } else {
        ctx.sink.error(unprotectedBindMessage(host, port));
      }
      return EXIT_ERROR;
    }
    if (!json) ctx.sink.write(`starting local daemon at ${host}:${port} …`);
    await runtime.start({ home, listen: `${host}:${port}`, piHome: opts.piHome });
    const up = await waitForDaemon(runtime, host, port, { sleep: startOpts.sleep });
    if (!up) {
      if (json) ctx.sink.write(JSON.stringify({ up: false, host, port, error: "not_healthy" }));
      else ctx.sink.error("daemon did not become healthy in time.");
      return EXIT_ERROR;
    }
    started = true;
    if (!json) ctx.sink.write(`daemon listening at ${host}:${port}`);
  }

  if (json) ctx.sink.write(JSON.stringify({ up: true, started, host, port }));
  return EXIT_OK;
}

export function registerDaemonCommands(
  program: Command,
  ctx: CliContext,
  setExit: (code: number) => void,
): void {
  const g = (): GlobalOptions => program.opts<GlobalOptions>();
  const daemon = program.command("daemon").description("manage the local daemon");

  daemon
    .command("status")
    .description("report daemon health")
    .action(async () => {
      const { up, host, port } = await daemonStatus(runtimeOf(ctx), g().host);
      if (g().json) ctx.sink.write(JSON.stringify({ up, host, port }));
      else ctx.sink.write(`daemon ${up ? "up" : "down"} at ${host}:${port}`);
      setExit(up ? EXIT_OK : EXIT_ERROR);
    });

  daemon
    .command("start")
    .description("start a local daemon")
    .action(async () => {
      setExit(await ensureLocalDaemon(ctx, g(), { json: g().json }));
    });

  daemon
    .command("stop")
    .description("stop the local daemon and wait for it to exit")
    .action(async () => {
      const { stopped, error } = await stopDaemon(resolveCtxHome(ctx, g()), runtimeOf(ctx));
      if (g().json) ctx.sink.write(JSON.stringify(error ? { stopped, error } : { stopped }));
      else if (error) ctx.sink.error(STILL_RUNNING_MESSAGE);
      else ctx.sink.write(stopped ? "daemon stopped" : "no running daemon found");
      setExit(stopped ? EXIT_OK : EXIT_ERROR);
    });

  daemon
    .command("restart")
    .description("restart the local daemon")
    .action(async () => {
      const home = resolveCtxHome(ctx, g());
      // A damaged config.json refuses the start: say so before the running daemon is stopped.
      const unusable = await reportingConfigErrors(ctx, g().host, g().json, () => {
        loadConfig(daemonPaths(home).config);
        return EXIT_OK;
      });
      if (unusable !== EXIT_OK) {
        setExit(unusable);
        return;
      }
      const { error } = await stopDaemon(home, runtimeOf(ctx));
      if (error) {
        // Starting now would find the old daemon still answering and report it as running.
        const { host, port } = parseHost(g().host);
        if (g().json) ctx.sink.write(JSON.stringify({ up: false, host, port, error }));
        else ctx.sink.error(STILL_RUNNING_MESSAGE);
        setExit(EXIT_ERROR);
        return;
      }
      setExit(await ensureLocalDaemon(ctx, g(), { json: g().json }));
    });

  daemon
    .command("set-password <password>")
    .description("set the daemon password (bcrypt-hashed into config.json)")
    .action(async (password: string) => {
      setExit(
        await reportingConfigErrors(ctx, g().host, g().json, () => {
          setDaemonPassword(resolveCtxHome(ctx, g()), password, runtimeOf(ctx));
          ctx.sink.write("password set; restart the daemon to enforce it.");
          return EXIT_OK;
        }),
      );
    });

  // top-level `onboard` — start/connect.
  program
    .command("onboard")
    .description("start a local daemon (if needed)")
    .action(async () => {
      setExit(await ensureLocalDaemon(ctx, g()));
    });
}
