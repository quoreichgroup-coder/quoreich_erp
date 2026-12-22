import { useState } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { keepDialogError } from "@/lib/maintenance-feedback";
import { DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { confirmLeavePage, DialogError, GuardedCancel, GuardedDialog, UnsavedZone, useUnsavedZone } from "@/components/maintenance/common/unsaved";

const answer = vi.hoisted(() => ({ confirm: vi.fn<(message: string) => Promise<boolean>>() }));
vi.mock("@/lib/app-dialogs", () => ({ appConfirm: answer.confirm }));
vi.mock("@/i18n", () => ({ tr: (key: string) => key }));

function Form({ busy = false, onClose }: { busy?: boolean; onClose: () => void }) {
  const [text, setText] = useState("");
  const [on, setOn] = useState(false);
  return <GuardedDialog busy={busy} onClose={onClose}>
    <DialogContent>
      <DialogTitle>Saisie</DialogTitle><DialogDescription>Essai</DialogDescription>
      <input aria-label="motif" value={text} onChange={(e) => setText(e.target.value)} />
      <Switch aria-label="option" checked={on} onCheckedChange={setOn} />
      <DialogError />
      <GuardedCancel>Annuler</GuardedCancel>
    </DialogContent>
  </GuardedDialog>;
}

/** L'avertissement du navigateur est-il armé ? Un `beforeunload` annulé le prouve. */
const unloadBlocked = () => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

beforeEach(() => { answer.confirm.mockReset(); });

describe("fenêtre gardée", () => {
  it("se ferme sans question quand rien n'a été saisi", () => {
    const onClose = vi.fn();
    render(<Form onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(answer.confirm).not.toHaveBeenCalled();
  });

  it("demande confirmation après une saisie, et garde la fenêtre si l'on refuse", async () => {
    const onClose = vi.fn();
    answer.confirm.mockResolvedValue(false);
    render(<Form onClose={onClose} />);
    fireEvent.change(screen.getByLabelText("motif"), { target: { value: "roulement usé" } });
    expect(unloadBlocked()).toBe(true);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(answer.confirm).toHaveBeenCalledWith("maintenance:unsaved.close_dialog"));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText("motif")).toHaveValue("roulement usé");
  });

  it("ferme après confirmation", async () => {
    const onClose = vi.fn();
    answer.confirm.mockResolvedValue(true);
    render(<Form onClose={onClose} />);
    fireEvent.change(screen.getByLabelText("motif"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("compte un interrupteur basculé comme une saisie", async () => {
    const onClose = vi.fn();
    answer.confirm.mockResolvedValue(false);
    render(<Form onClose={onClose} />);
    fireEvent.click(screen.getByRole("switch", { name: "option" }));
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(answer.confirm).toHaveBeenCalledTimes(1));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("ne pose la question qu'une fois tant qu'elle est ouverte", async () => {
    let reply: (leave: boolean) => void = () => {};
    answer.confirm.mockImplementation(() => new Promise<boolean>((resolve) => { reply = resolve; }));
    const onClose = vi.fn();
    render(<Form onClose={onClose} />);
    fireEvent.change(screen.getByLabelText("motif"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    fireEvent.click(screen.getByRole("button", { name: "Annuler" }));
    expect(answer.confirm).toHaveBeenCalledTimes(1);
    await act(async () => { reply(true); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ne se ferme pas pendant l'enregistrement", () => {
    const onClose = vi.fn();
    render(<Form busy onClose={onClose} />);
    expect(screen.getByRole("button", { name: "Annuler" })).toBeDisabled();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect(answer.confirm).not.toHaveBeenCalled();
  });

  it("montre le refus dans la fenêtre, et repart sans message à la réouverture", () => {
    const { unmount } = render(<Form onClose={() => {}} />);
    expect(screen.queryByRole("alert")).toBeNull();
    act(() => keepDialogError("Quantité supérieure au stock"));
    expect(screen.getByRole("alert")).toHaveTextContent("Quantité supérieure au stock");
    unmount();
    render(<Form onClose={() => {}} />);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("désarme l'avertissement du navigateur une fois fermée", () => {
    const { unmount } = render(<Form onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText("motif"), { target: { value: "x" } });
    expect(unloadBlocked()).toBe(true);
    unmount();
    expect(unloadBlocked()).toBe(false);
  });
});

function Card({ server }: { server: string }) {
  const zone = useUnsavedZone();
  const [value, setValue] = useState(server);
  return <>
    <input aria-label="heures" value={value} onChange={(e) => setValue(e.target.value)} />
    <button onClick={zone.saved}>Enregistré</button>
  </>;
}
const Page = ({ version, server }: { version: number; server: string }) =>
  <UnsavedZone version={version}><Card server={server} /></UnsavedZone>;

describe("formulaire de page", () => {
  it("garde la saisie quand une autre carte fait changer la version", () => {
    const { rerender } = render(<Page version={1} server="8" />);
    fireEvent.change(screen.getByLabelText("heures"), { target: { value: "12" } });
    rerender(<Page version={2} server="10" />);
    expect(screen.getByLabelText("heures")).toHaveValue("12");
  });

  it("affiche les valeurs à jour quand rien n'est saisi, et après son propre enregistrement", () => {
    const { rerender } = render(<Page version={1} server="8" />);
    rerender(<Page version={2} server="10" />);
    expect(screen.getByLabelText("heures")).toHaveValue("10");
    fireEvent.change(screen.getByLabelText("heures"), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistré" }));
    rerender(<Page version={3} server="12,5" />);
    expect(screen.getByLabelText("heures")).toHaveValue("12,5");
  });

  it("laisse un bouton de retour quitter sans question tant que rien n'est saisi, et demande sinon", async () => {
    answer.confirm.mockResolvedValue(false);
    render(<Page version={1} server="8" />);
    expect(await confirmLeavePage()).toBe(true);
    expect(answer.confirm).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("heures"), { target: { value: "12" } });
    expect(await confirmLeavePage()).toBe(false);
    expect(answer.confirm).toHaveBeenCalledWith("maintenance:unsaved.leave_page");
  });

  it("demande avant de suivre un lien interne, et le suit après accord", async () => {
    answer.confirm.mockResolvedValue(true);
    const followed = vi.fn((event: Event) => event.preventDefault());
    render(<><Page version={1} server="8" /><a href="/maintenance/transactions" onClick={(e) => followed(e.nativeEvent)}>Transactions</a></>);
    const link = screen.getByRole("link", { name: "Transactions" });
    fireEvent.click(link);
    expect(answer.confirm).not.toHaveBeenCalled();
    expect(followed).toHaveBeenCalledTimes(1);
    fireEvent.change(screen.getByLabelText("heures"), { target: { value: "12" } });
    fireEvent.click(link);
    expect(answer.confirm).toHaveBeenCalledWith("maintenance:unsaved.leave_page");
    expect(followed).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(followed).toHaveBeenCalledTimes(2));
  });
});
