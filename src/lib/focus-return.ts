let pointerOrigin: HTMLElement | null = null;

function usable(element: HTMLElement | null): element is HTMLElement {
  return !!element?.isConnected && !element.matches(':disabled, [aria-disabled="true"]')
    && !element.closest('[hidden], [inert], [aria-hidden="true"]');
}

export function rememberFocusOrigin(target: EventTarget | null) {
  if (!(target instanceof Element)) return;
  const control = target.closest<HTMLElement>('button, a[href], input, select, textarea, [role="button"], [tabindex]');
  if (control && !control.hasAttribute("disabled")) pointerOrigin = control;
}

export function captureFocusOrigin(): HTMLElement | null {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== document.body && active !== document.documentElement) return active;
  return usable(pointerOrigin) ? pointerOrigin : null;
}

export function pageFocusTarget(): HTMLElement | null {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-qerp-page-title], main h1, main h2')).find(usable) ?? null;
}

export function restoreFocus(explicit: HTMLElement | null, captured: HTMLElement | null) {
  const active = document.activeElement;
  const openDialog = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')).filter(usable).pop() ?? null;
  const candidates = [explicit, captured, openDialog, pageFocusTarget()].filter(usable);
  // A new dialog owns focus during a handoff; a parent dialog may receive its own initiator.
  const activeDialog = active instanceof HTMLElement ? active.closest('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]') : null;
  if (activeDialog && (!candidates[0] || !activeDialog.contains(candidates[0]))) return true;
  for (const target of candidates) {
    if (!target.matches('button, a[href], input, select, textarea, [tabindex]')) target.tabIndex = -1;
    target.focus({ preventScroll: true });
    if (document.activeElement === target) return true;
  }
  return false;
}
