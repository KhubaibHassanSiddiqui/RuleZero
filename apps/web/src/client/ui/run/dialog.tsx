'use client';

import { useEffect, useId, useRef, type ReactNode } from 'react';

/** A native modal dialog: the browser keeps focus inside it, closes it on Escape and restores focus. */
export function Dialog({
  title,
  onClose,
  className,
  children,
}: Readonly<{ title: string; onClose: () => void; className?: string; children: ReactNode }>) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    // React's `autoFocus` runs before the dialog is open, so focus would land on the first control:
    // in a confirmation, the destructive one.
    element?.querySelector<HTMLElement>('[data-initial-focus]')?.focus();
    return () => {
      element?.close();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className={className ?? 'dialog'}
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h2 id={heading}>{title}</h2>
      {children}
    </dialog>
  );
}
