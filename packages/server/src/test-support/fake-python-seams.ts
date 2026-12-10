import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { vi, type Mock } from "vitest";

import { systemClock } from "../python/managed-python-system.js";
import type {
  ExitStatus,
  PythonSeams,
  SpawnedProcess,
  SpawnSpec,
} from "../python/managed-python.js";
import { UV_ARCHIVES } from "../python/python-set.js";
import { buildTarGz } from "./tar-fixture.js";

/**
 * The managed Python's seams (`PythonSeams`) over fakes, for tests that run a whole daemon: no download, no process,
 * a host that reports what the test says. A process lives until the test (or a signal) ends it. The clock is the
 * system one, so a test that needs to move time builds its own `ManagedPython`.
 */

export type FakeKind = "probe" | "venv" | "install" | "check";

export interface FakeSpawn {
  kind: FakeKind;
  spec: SpawnSpec;
  proc: FakePythonProcess;
}

let nextPid = 40_000;

/** A process the test controls: it exits when told to, or on SIGTERM/SIGKILL. */
export class FakePythonProcess implements SpawnedProcess {
  readonly pid: number | undefined = nextPid++;
  readonly signals: NodeJS.Signals[] = [];
  private text = "";
  private readonly done = Promise.withResolvers<ExitStatus>();
  readonly exited: Promise<ExitStatus> = this.done.promise;

  output(): string {
    return this.text;
  }

  signalGroup(signal: NodeJS.Signals): void {
    this.signals.push(signal);
    this.done.resolve({ code: null, signal });
  }

  exit(code: number, output = ""): void {
    this.text += output;
    this.done.resolve({ code, signal: null });
  }
}

export interface FakePythonSeams extends PythonSeams {
  /** Every process the managed Python started, in order. */
  spawned: FakeSpawn[];
  /** What each kind of process does when it starts; the default is a clean success (the probe finds nothing). */
  handlers: Partial<Record<FakeKind, (spawned: FakeSpawn) => void>>;
  download: Mock<PythonSeams["download"]>;
}

function kindOf(spec: SpawnSpec): FakeKind {
  if (spec.args[0] === "venv") return "venv";
  if (spec.args[0] === "pip") return "install";
  return spec.args[1]?.includes("find_spec") ? "probe" : "check";
}

const defaultHandlers: Record<FakeKind, (spawned: FakeSpawn) => void> = {
  probe: ({ proc }) => proc.exit(0, "PI_STUDIO_PROBE 0 0 0\n"),
  venv: ({ spec, proc }) => {
    mkdirSync(join(spec.args.at(-1) ?? "", "bin"), { recursive: true });
    proc.exit(0);
  },
  install: ({ proc }) => proc.exit(0),
  check: ({ proc }) => proc.exit(0),
};

/** A linux-x64 host with a glibc new enough, plenty of disk and no load; `python3` on its `PATH` unless `python3` is `null`. */
export function fakePythonSeams(options: { python3?: string | null } = {}): FakePythonSeams {
  const spawned: FakeSpawn[] = [];
  const handlers: FakePythonSeams["handlers"] = {};
  const download = vi.fn<PythonSeams["download"]>(async (_archive, file) => {
    writeFileSync(
      file,
      buildTarGz([{ name: UV_ARCHIVES["linux-x64"].entry, content: "#!/bin/sh\n", mode: 0o755 }]),
    );
  });
  return {
    spawned,
    handlers,
    download,
    spawn: (spec) => {
      const entry: FakeSpawn = { kind: kindOf(spec), spec, proc: new FakePythonProcess() };
      spawned.push(entry);
      (handlers[entry.kind] ?? defaultHandlers[entry.kind])(entry);
      return entry.proc;
    },
    clock: systemClock,
    host: {
      platform: "linux",
      arch: "x64",
      glibc: () => Promise.resolve("2.35"),
      figures: () => ({ load1: 0.1, cpus: 4, availableBytes: 8 * 1024 ** 3 }),
      freeBytes: () => Promise.resolve(50 * 1024 ** 3),
      which: () => Promise.resolve(options.python3 === undefined ? null : options.python3),
    },
    isAlive: () => false,
  };
}
