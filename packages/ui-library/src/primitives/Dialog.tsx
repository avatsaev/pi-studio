/**
 * Dialog — generic centered modal chrome (overlay + card + header/title/close + optional footer),
 * wrapping Radix `Dialog` (design-system.md § Overlays: `@radix-ui/react-dialog` for
 * dialogs/menus/tooltips/popovers). Every feature-specific modal (workspace picker today; rename/
 * confirm dialogs later) SHOULD build on this instead of hand-rolling `Dialog.Root/Portal/Overlay/
 * Content` again — only the body content and footer actions vary per use.
 */

import { useEffect, useRef, type ComponentPropsWithoutRef, type ReactNode } from "react";
import * as RadixDialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { clsx } from "clsx";
import { IconButton } from "./IconButton.js";
import styles from "./Dialog.module.css";

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** Body content between the header and the optional footer. */
  children?: ReactNode;
  /** Sticky action row rendered under the body (e.g. Cancel/Confirm buttons). */
  footer?: ReactNode;
  /** Content card width; defaults to 500px (design-system.md § Overlays desktop dialog sizing). */
  width?: number | string;
  /** Extra class applied to the content card, for callers that need to tweak body sizing. */
  className?: string;
  /**
   * Omit the header bar's reserved height and float the close button over the body instead.
   * Use for content (e.g. an image lightbox) that should sit dead-center in the viewport rather
   * than be pushed down by an asymmetric top-only header. `title` remains as an accessible
   * (visually hidden) label for the dialog.
   */
  bare?: boolean;
  /**
   * Forwarded to Radix `Dialog.Content`. Call `preventDefault()` to keep this dialog open —
   * REQUIRED when a second dialog is stacked on top of this one: the two contents are DOM
   * siblings (each portals to `body`), so a pointerdown inside the upper dialog reads as an
   * outside-interaction on this one and would otherwise dismiss both at once.
   */
  onInteractOutside?: ComponentPropsWithoutRef<typeof RadixDialog.Content>["onInteractOutside"];
  onEscapeKeyDown?: ComponentPropsWithoutRef<typeof RadixDialog.Content>["onEscapeKeyDown"];
  /**
   * Forwarded to Radix `Dialog.Content`. Radix's own default restores focus to whatever had it
   * before the dialog opened; call `preventDefault()` and focus a specific element instead when
   * that default is wrong for this dialog's own state (e.g. after closing back to a caller-chosen
   * fallback rather than nothing).
   */
  onCloseAutoFocus?: ComponentPropsWithoutRef<typeof RadixDialog.Content>["onCloseAutoFocus"];
  /**
   * Forwarded to Radix `Dialog.Content`. Radix's own default on open focuses the first focusable
   * descendant in DOM order — which is always this primitive's own header Close button, since it
   * is rendered before `children`, regardless of any `autoFocus` a caller places on a body/footer
   * element (React's native `autofocus` commit does not reliably win a race against Radix's own
   * `FocusScope` mount effect). Call `preventDefault()` and focus the desired element explicitly
   * whenever the default Close-button focus is wrong for this dialog's content.
   */
  onOpenAutoFocus?: ComponentPropsWithoutRef<typeof RadixDialog.Content>["onOpenAutoFocus"];
}

/** Re-exported so callers can wrap a footer button in `<Dialog.Close asChild>` to auto-dismiss
 * without threading `onOpenChange(false)` through their own click handler. */
export const DialogClose = RadixDialog.Close;

/** A Radix menu popup (`DropdownMenu`/`ContextMenu`) that is currently open. */
const OPEN_MENU_SELECTOR = '[role="menu"][data-state="open"]';

/**
 * Tracks whether a menu was open when the latest pointer interaction began. A modal menu closes on
 * the same `pointerdown` that Radix then offers to this dialog as an outside-interaction (menus
 * portal to `body`, outside the dialog's DOM, and the dialog's own layer is no longer shadowed once
 * the menu has unmounted), so dismissing a menu by clicking anywhere closed the whole dialog.
 * The capture-phase `pointerdown` runs before either layer's own listener, so the flag still
 * reflects the pre-dismiss state; it is cleared after the following `click`, because Radix defers a
 * touch `pointerdown` to that `click`.
 */
function useMenuOpenAtPointerDown(active: boolean) {
  const ref = useRef(false);
  useEffect(() => {
    if (!active) return;
    const onPointerDown = (): void => {
      ref.current = document.querySelector(OPEN_MENU_SELECTOR) !== null;
    };
    const onClick = (): void => {
      setTimeout(() => {
        ref.current = false;
      }, 0);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("click", onClick, true);
      ref.current = false;
    };
  }, [active]);
  return ref;
}

export function Dialog({
  open,
  onOpenChange,
  title,
  children,
  footer,
  width,
  className,
  bare = false,
  onInteractOutside,
  onEscapeKeyDown,
  onCloseAutoFocus,
  onOpenAutoFocus,
}: DialogProps) {
  const menuOpenAtPointerDown = useMenuOpenAtPointerDown(open);
  const handleInteractOutside: DialogProps["onInteractOutside"] = (event) => {
    const type = event.detail.originalEvent.type;
    if ((type === "pointerdown" || type === "click") && menuOpenAtPointerDown.current) {
      event.preventDefault();
      return;
    }
    onInteractOutside?.(event);
  };
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className={styles.overlay} />
        <div className={styles.contentWrapper}>
          <RadixDialog.Content
            className={clsx(styles.dialog, bare && styles.bare, className)}
            style={width !== undefined ? { width } : undefined}
            onInteractOutside={handleInteractOutside}
            onEscapeKeyDown={onEscapeKeyDown}
            onCloseAutoFocus={onCloseAutoFocus}
            onOpenAutoFocus={onOpenAutoFocus}
          >
            {bare ? (
              <RadixDialog.Title className={styles.visuallyHidden}>{title}</RadixDialog.Title>
            ) : (
              <div className={styles.header}>
                <RadixDialog.Title className={styles.title}>{title}</RadixDialog.Title>
                <RadixDialog.Close asChild>
                  <IconButton size="sm" aria-label="Close">
                    <X size={16} />
                  </IconButton>
                </RadixDialog.Close>
              </div>
            )}
            <div className={clsx(styles.body, bare && styles.bareBody)}>{children}</div>
            {bare && (
              <RadixDialog.Close asChild>
                <IconButton
                  size="sm"
                  aria-label="Close"
                  className={styles.bareCloseBtn}
                  style={{
                    background: "var(--pi-color-surface1)",
                    border: "1px solid var(--pi-color-border)",
                    borderRadius: "50%",
                  }}
                >
                  <X size={16} />
                </IconButton>
              </RadixDialog.Close>
            )}
            {footer && <div className={styles.footer}>{footer}</div>}
          </RadixDialog.Content>
        </div>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
