/**
 * YourPackages — the "Your packages" section of Settings → Extensions (swe/features/
 * extension-packs-settings.md § Your packages): an install field that takes a source or a pasted
 * `pi install …` command (live feedback and a "Use npm:<name>" fix from
 * `pi-packages-presentation.ts`; Install confirms first), then a row per installed package no
 * added pack lists (`PackageRow`). A failed install shows under the field.
 */

import { useState } from "react";
import type { PiPackageInfo } from "@av-pi-studio/protocol";
import { Button, Spinner, TextInput } from "@av-pi-studio/ui-library";
import { getHost } from "../../host/install.js";
import { FailureNote, PackageRow, type PackageActions } from "./PackageRows.js";
import { installConfirmText, installFieldState } from "./pi-packages-presentation.js";
import styles from "./ExtensionsPanel.module.css";

export interface YourPackagesProps {
  /** `undefined` while the list loads or when it failed (`error`). */
  packages: readonly PiPackageInfo[] | undefined;
  error: string | undefined;
  actions: PackageActions;
  installing: boolean;
  /** `text` is the field's text; `source` what it parsed to. Resolves `true` when it installed. */
  onInstall: (text: string, source: string) => Promise<boolean>;
}

export function YourPackages({
  packages,
  error,
  actions,
  installing,
  onInstall,
}: YourPackagesProps) {
  const [text, setText] = useState("");
  const field = installFieldState(text);
  const busy = actions.operation !== null;
  const fieldFailure =
    actions.failure && actions.failureRow === undefined ? actions.failure : undefined;

  async function handleInstall() {
    if (field.source === undefined || busy) return;
    if (!(await getHost().dialogs.confirm(installConfirmText(field.source)))) return;
    if (await onInstall(text, field.source)) setText("");
  }

  return (
    <section className={styles.section} aria-labelledby="your-packages-title">
      <div className={styles.sectionHead}>
        <h3 id="your-packages-title" className={styles.sectionLabel}>
          Your packages
        </h3>
      </div>
      <div className={styles.card}>
        <div className={styles.install}>
          <form
            className={styles.installRow}
            onSubmit={(e) => {
              e.preventDefault();
              void handleInstall();
            }}
          >
            <TextInput
              className={styles.installInput}
              placeholder="npm:pi-web-access, git:github.com/owner/repo, or pi install …"
              value={text}
              onChange={(e) => setText(e.target.value)}
              aria-label="Package to install"
              aria-describedby="install-field-hint"
              disabled={busy}
            />
            <Button
              size="sm"
              type="submit"
              disabled={field.source === undefined || busy}
              loading={installing}
            >
              Install
            </Button>
          </form>
          {(field.hint || installing) && (
            <div id="install-field-hint" className={styles.installHint}>
              {installing ? (
                <span className={styles.busy} role="status">
                  <Spinner size="xs" /> Installing… This can take several minutes
                </span>
              ) : (
                <span className={field.source === undefined ? styles.hintProblem : styles.meta}>
                  {field.hint}
                </span>
              )}
              {!installing && field.suggestion && (
                <Button size="xs" variant="ghost" onClick={() => setText(field.suggestion!)}>
                  Use {field.suggestion}
                </Button>
              )}
            </div>
          )}
          {fieldFailure && (
            <FailureNote failure={fieldFailure} onDismiss={actions.onDismissFailure} />
          )}
        </div>
        {packages === undefined ? (
          <p className={error ? styles.emptyError : styles.empty}>
            {error ?? (
              <>
                <Spinner size="xs" /> Loading packages…
              </>
            )}
          </p>
        ) : packages.length === 0 ? (
          <p className={styles.empty}>No packages of your own yet.</p>
        ) : (
          packages.map((pkg) => <PackageRow key={pkg.identity} pkg={pkg} actions={actions} />)
        )}
      </div>
    </section>
  );
}
