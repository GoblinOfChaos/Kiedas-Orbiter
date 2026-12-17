import { useEffect } from 'react';

const TEXT_CONTROL = 'input, textarea, select, option, [contenteditable]:not([contenteditable="false"])';

export function isPanelTextControl(target) {
  return !!(target?.isContentEditable || target?.closest?.(TEXT_CONTROL));
}

export function handlePanelEscape(event, onClose) {
  if (event.key !== 'Escape' || isPanelTextControl(event.target)) return;
  event.preventDefault();
  onClose();
}

export function handlePanelPointerDown(event, onClose, cardSelector, panel = '.preview-acq-drawer') {
  const target = event.target;
  if (!target?.closest || isPanelTextControl(target)) return;
  const element = panel?.current ?? panel;
  if (typeof element === 'string' ? target.closest(element) : element?.contains?.(target)) return;
  if (target.closest('[data-bug-reporter-modal]') || (cardSelector && target.closest(cardSelector))) return;
  onClose();
}

export function usePanelClosingRule({ open, onClose, cardSelector, panel, enabled = true, escape = true }) {
  useEffect(() => {
    if (!enabled || !open) return undefined;
    const onKeyDown = (event) => handlePanelEscape(event, onClose);
    const onPointerDown = (event) => handlePanelPointerDown(event, onClose, cardSelector, panel);
    if (escape) document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      if (escape) document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [open, onClose, cardSelector, panel, enabled, escape]);
}
