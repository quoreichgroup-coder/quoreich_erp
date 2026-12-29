import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ save: vi.fn(), confirm: vi.fn(), toast: vi.fn() }));
vi.mock("@/hooks/use-smart-notes", () => ({ saveNote: m.save, deleteNote: vi.fn() }));
vi.mock("@/lib/app-dialogs", () => ({ appConfirm: m.confirm }));
vi.mock("sonner", () => ({ toast: { error: m.toast, success: vi.fn() } }));
vi.mock("@/components/notes/SmartNotesHost", () => ({ SmartNotesHost: () => { throw new Error("module introuvable"); } }));
import { NoteEditor } from "@/components/notes/NoteEditor";
import { SmartNotesMount } from "@/components/notes/SmartNotesMount";
import { leaveNote } from "@/lib/smart-notes-leaving";
import { setNotesOpen } from "@/lib/smart-notes-panel";

const note = { id: "n1", version: 1, title: "T", body: "B", checklist: [], pinned: false, created_at: "", updated_at: "" };
const leave = async (then: () => void) => { await act(async () => { leaveNote(then); }); };

describe("Smart Notes : quitter sans perdre son texte", () => {
  beforeEach(() => { m.save.mockReset(); m.confirm.mockReset(); m.toast.mockReset(); });
  const edit = () => {
    const back = vi.fn();
    const view = render(<NoteEditor note={note} module="GL" userId="u1" onSaved={vi.fn()} onBack={back} />);
    fireEvent.change(screen.getByLabelText("Votre note"), { target: { value: "important" } });
    return { back, view };
  };

  it("échec : demande avant de fermer, et « non » garde le texte à l'écran", async () => {
    m.save.mockRejectedValue(new Error("réseau"));
    const { back, view } = edit();
    const then = vi.fn();
    m.confirm.mockResolvedValueOnce(false);
    await leave(then);
    expect(then).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Votre note")).toHaveValue("important");
    m.confirm.mockResolvedValueOnce(true);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Retour à la liste" })); });
    expect(back).toHaveBeenCalledTimes(1);
    const sent = m.save.mock.calls.length;
    await act(async () => { view.unmount(); });
    expect(m.save).toHaveBeenCalledTimes(sent);
  });

  it("enregistre d'abord, puis ferme sans question", async () => {
    m.save.mockResolvedValue({ ...note, version: 2 });
    edit();
    const then = vi.fn();
    await leave(then);
    expect(m.save).toHaveBeenCalledTimes(1);
    expect(m.confirm).not.toHaveBeenCalled();
    expect(then).toHaveBeenCalledTimes(1);
  });

  it("panneau en échec : il se ferme avec un message, la page reste", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<><p>Facture en cours</p><SmartNotesMount /></>);
    act(() => setNotesOpen(true));
    await waitFor(() => expect(m.toast).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Facture en cours")).toBeInTheDocument();
    quiet.mockRestore();
  });
});
