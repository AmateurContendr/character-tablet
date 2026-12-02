import { useEffect, useId, useRef, type ReactNode } from 'react';

/**
 * Accessible bottom sheet built on <dialog> (native focus trap + Escape). Anchored to the bottom on
 * phones for one-handed use; centered on wide screens.
 */
export function BottomSheet({ open, onClose, title, children, footer, wide }: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal?.();
    if (!open && d.open) d.close();
  }, [open]);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    const onCancel = (e: Event) => { e.preventDefault(); onClose(); };
    d.addEventListener('cancel', onCancel);
    return () => d.removeEventListener('cancel', onCancel);
  }, [onClose]);
  if (!open) return null;
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={`no-print m-0 mt-auto w-full max-w-none rounded-t-2xl border border-rule bg-card p-0 text-ink shadow-2xl backdrop:bg-black/40 md:m-auto md:rounded-2xl ${wide ? 'md:max-w-2xl' : 'md:max-w-lg'}`}
      style={{ maxHeight: '88dvh' }}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}
    >
      <div className="flex max-h-[88dvh] flex-col">
        <div className="flex items-center gap-2 border-b border-rule px-4 py-2">
          <div aria-hidden className="absolute left-1/2 top-1.5 h-1 w-10 -translate-x-1/2 rounded-full bg-rule md:hidden" />
          <h2 id={titleId} className="font-display flex-1 pt-1 text-lg font-semibold">{title}</h2>
          <button type="button" className="btn btn-ghost" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-3">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-rule px-4 py-3 safe-bottom">{footer}</div>}
      </div>
    </dialog>
  );
}
