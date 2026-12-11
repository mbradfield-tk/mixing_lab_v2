import { useEffect, useRef, type ReactNode } from "react";

const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/**
 * Modal dialog (`.modal` on a `.modal-backdrop`). Focus moves into the dialog when it opens, Tab and
 * Shift+Tab cycle through its controls, Escape calls `onClose`, and focus goes back to the element that
 * had it before the dialog opened. Render it only while the dialog is open.
 */
export function Modal({
  labelledBy,
  onClose,
  children,
}: {
  /** Id of the dialog's heading. */
  labelledBy: string;
  /** Escape was pressed: do what the dialog's Cancel button does. */
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // The dialog itself takes focus, so its title is announced and no action is one keypress away.
    node.focus();

    // Listens on the document: a focused button that becomes disabled drops focus to <body>.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        close.current();
        return;
      }
      if (e.key !== "Tab") return;
      const items = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const first = items[0];
      const last = items[items.length - 1];
      const current = document.activeElement;
      const inside = node.contains(current);
      if (!items.length) node.focus();
      else if (e.shiftKey && (!inside || current === node || current === first)) last.focus();
      else if (!e.shiftKey && (!inside || current === last)) first.focus();
      else return;
      e.preventDefault();
    };
    const onFocusIn = (e: FocusEvent) => {
      if (e.target instanceof Node && !node.contains(e.target)) node.focus();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocusIn);
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  return (
    <div className="modal-backdrop">
      <div ref={dialog} className="modal" role="dialog" aria-modal="true" aria-labelledby={labelledBy} tabIndex={-1}>
        {children}
      </div>
    </div>
  );
}
