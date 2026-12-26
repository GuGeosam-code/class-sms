import { useEffect, useState } from 'react';

function isTextInput(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.tagName === 'TEXTAREA') return true;
  if (el.tagName === 'INPUT') {
    const type = (el as HTMLInputElement).type.toLowerCase();
    return !['checkbox', 'radio', 'button', 'submit', 'file', 'range'].includes(type);
  }
  return false;
}

/**
 * Detects when an on-screen keyboard is likely open (a text input/textarea is focused)
 * so fixed bottom navigation and action bars do not jump up and cover the screen.
 */
export function useKeyboardOpen(): boolean {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    let blurTimer: number | null = null;

    const handleFocusIn = (e: FocusEvent) => {
      if (blurTimer != null) {
        window.clearTimeout(blurTimer);
        blurTimer = null;
      }
      if (isTextInput(e.target)) {
        setOpen(true);
      }
    };

    const handleFocusOut = () => {
      if (blurTimer != null) window.clearTimeout(blurTimer);
      blurTimer = window.setTimeout(() => {
        if (!isTextInput(document.activeElement)) {
          setOpen(false);
        }
      }, 120);
    };

    document.addEventListener('focusin', handleFocusIn);
    document.addEventListener('focusout', handleFocusOut);
    return () => {
      if (blurTimer != null) window.clearTimeout(blurTimer);
      document.removeEventListener('focusin', handleFocusIn);
      document.removeEventListener('focusout', handleFocusOut);
    };
  }, []);

  return open;
}
