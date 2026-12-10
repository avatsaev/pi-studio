/**
 * `usePiPackagesQuery`/`usePiPackageOperations` — the package rows of Settings → Extensions
 * (swe/features/extension-packs-settings.md § Your packages). The list is
 * `pi_packages_list_request` as a TanStack Query, re-listed on `skills_changed` (every package
 * change broadcasts it) and on `extension_packs_changed` (a pack sync installs and removes
 * packages). Install, uninstall and on/off are one request at a time, for pack rows and your rows
 * alike; the answer's package list replaces the cache, never optimistically. A request that worked
 * shows a toast; a failure stays on screen until the next request or a dismiss.
 */

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { PiPackagesListResponse } from "@av-pi-studio/protocol";
import { useToastStore } from "@av-pi-studio/ui-library";
import { useConnectionStore } from "../../lib/connection/connection-store.js";
import { rpcKeys } from "../../lib/connection/rpc-keys.js";
import {
  packageErrorText,
  packageSuccessText,
  type PiPackageOperation,
} from "./pi-packages-presentation.js";
import { refetchesPiPackages } from "./prerequisite-line.js";

export function usePiPackagesQuery() {
  const client = useConnectionStore((s) => s.client);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!client) return;
    const refetch = () => void queryClient.invalidateQueries({ queryKey: rpcKeys.piPackages() });
    const offSkills = client.onSkillsChanged(refetch);
    // A prerequisite's state moving (Python for plots) changes no package: no refetch (L2).
    const offPacks = client.onExtensionPacksChanged((reason) => {
      if (refetchesPiPackages(reason)) refetch();
    });
    return () => {
      offSkills();
      offPacks();
    };
  }, [client, queryClient]);

  return useQuery<PiPackagesListResponse>({
    queryKey: rpcKeys.piPackages(),
    queryFn: () => {
      if (!client) throw new Error("not connected");
      return client.listPiPackages();
    },
    enabled: Boolean(client),
  });
}

/** How the last failed request ended. */
export interface PiPackageFailure {
  operation: PiPackageOperation;
  message: string;
  /** pi's redacted stderr tail, shown behind "Show details". */
  details?: string;
}

export interface UsePiPackageOperations {
  operation: PiPackageOperation | null;
  failure: PiPackageFailure | null;
  /** `text` is the install field's text (the daemon parses it); `source` what it parsed to. */
  install: (text: string, source: string) => Promise<boolean>;
  remove: (source: string) => Promise<void>;
  setEnabled: (source: string, enabled: boolean) => Promise<void>;
  clearFailure: () => void;
}

export function usePiPackageOperations(): UsePiPackageOperations {
  const client = useConnectionStore((s) => s.client);
  const queryClient = useQueryClient();
  const [operation, setOperation] = useState<PiPackageOperation | null>(null);
  const [failure, setFailure] = useState<PiPackageFailure | null>(null);

  async function run(
    op: PiPackageOperation,
    request: (c: NonNullable<typeof client>) => Promise<{
      ok: boolean;
      error?: string;
      message?: string;
      stderr?: string;
      packages: PiPackagesListResponse["packages"];
    }>,
  ): Promise<boolean> {
    if (!client || operation) return false;
    setOperation(op);
    setFailure(null);
    try {
      const answer = await request(client);
      queryClient.setQueryData<PiPackagesListResponse>(rpcKeys.piPackages(), (previous) =>
        previous ? { ...previous, packages: answer.packages } : previous,
      );
      if (answer.ok) {
        useToastStore.getState().show(packageSuccessText(op), { variant: "success" });
      } else {
        setFailure({
          operation: op,
          message: packageErrorText(answer),
          ...(answer.stderr ? { details: answer.stderr } : {}),
        });
      }
      return answer.ok;
    } catch (err) {
      setFailure({
        operation: op,
        message: err instanceof Error ? err.message : "The request failed.",
      });
      // The daemon finishes the change regardless of a dropped answer: re-list to see it.
      void queryClient.invalidateQueries({ queryKey: rpcKeys.piPackages() });
      return false;
    } finally {
      setOperation(null);
    }
  }

  return {
    operation,
    failure,
    install: (text, source) => run({ kind: "install", source }, (c) => c.installPiPackage(text)),
    remove: async (source) => {
      await run({ kind: "remove", source }, (c) => c.removePiPackage(source));
    },
    setEnabled: async (source, enabled) => {
      await run({ kind: "toggle", source, enabled }, (c) => c.setPiPackageEnabled(source, enabled));
    },
    clearFailure: () => setFailure(null),
  };
}
