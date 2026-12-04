import { captureFocusOrigin } from "@/lib/focus-return";

type DialogKind = "prompt" | "confirm" | "alert";
export interface AppDialogRequest {
  id: number;
  kind: DialogKind;
  message: string;
  initialValue: string;
  opener: HTMLElement | null;
  finish: (value: string | boolean | null) => void;
}

let nextId = 0;
let queue: AppDialogRequest[] = [];
const listeners = new Set<() => void>();
const notify = () => listeners.forEach(listener => listener());

function request(kind: DialogKind, message: string, initialValue = ""): Promise<string | boolean | null> {
  return new Promise(resolve => {
    queue = [...queue, { id: ++nextId, kind, message, initialValue, opener: captureFocusOrigin(), finish: resolve }];
    notify();
  });
}

/** Dialogues asynchrones de l'application : attendre la réponse avant toute écriture. */
export async function appPrompt(message: string, defaultValue = ""): Promise<string | null> {
  return await request("prompt", message, defaultValue) as string | null;
}
export async function appConfirm(message: string): Promise<boolean> {
  return await request("confirm", message) === true;
}
export async function appAlert(message: string): Promise<void> {
  await request("alert", message);
}

export const subscribeAppDialogs = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const currentAppDialog = () => queue[0] ?? null;

export function finishAppDialog(id: number, result: string | boolean | null) {
  const current = queue[0];
  if (!current || current.id !== id) return;
  queue = queue.slice(1); notify(); current.finish(result);
}

export function cancelAppDialogs() {
  const previous = queue; queue = []; notify();
  previous.forEach(dialog => dialog.finish(dialog.kind === "confirm" ? false : null));
}
