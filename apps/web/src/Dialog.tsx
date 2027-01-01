import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
export function Dialog({
  label,
  onClose,
  children,
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const [node] = useState(() => document.createElement('div')),
    close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    document.body.append(node);
    const siblings = [...document.body.children].filter(
        (e): e is HTMLElement => e instanceof HTMLElement && e !== node,
      ),
      previous = siblings.map((e) => e.inert);
    siblings.forEach((e) => (e.inert = true));
    const focusable = () =>
      [
        ...node.querySelectorAll<HTMLElement>(
          'button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],[tabindex="0"]',
        ),
      ].filter((e) => e.getClientRects().length > 0);
    (
      node.querySelector<HTMLElement>('[data-dialog-initial]') ??
      node.querySelector<HTMLElement>('input,select,textarea') ??
      focusable()[0]
    )?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close.current();
      }
      if (e.key === 'Tab') {
        const items = focusable(),
          first = items[0],
          last = items.at(-1);
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('keydown', key);
      siblings.forEach((e, i) => (e.inert = previous[i] ?? false));
      node.remove();
      if (opener?.isConnected && opener.getClientRects().length) opener.focus();
      else document.getElementById('main-content')?.focus();
    };
  }, [node]);
  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close.current();
      }}
    >
      <section className="modal" role="dialog" aria-modal="true" aria-label={label}>
        {children}
      </section>
    </div>,
    node,
  );
}
