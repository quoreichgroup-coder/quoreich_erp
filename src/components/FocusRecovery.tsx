import { useEffect } from "react";
import { captureFocusOrigin, rememberFocusOrigin, restoreFocus } from "@/lib/focus-return";

/** Restore a stable page focus when an asynchronous action removes its focused button. */
export function FocusRecovery() {
  useEffect(() => {
    let focused: HTMLElement | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const remember = () => { focused = captureFocusOrigin(); };
    const pointer = (event: PointerEvent) => rememberFocusOrigin(event.target);
    document.addEventListener("pointerdown", pointer, true);
    document.addEventListener("focusin", remember);
    const observer = new MutationObserver(() => {
      if (!focused || focused.isConnected || document.activeElement !== document.body) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (document.activeElement === document.body) restoreFocus(null, null);
      }, 0);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => { observer.disconnect(); clearTimeout(timer); document.removeEventListener("pointerdown", pointer, true); document.removeEventListener("focusin", remember); };
  }, []);
  return null;
}
