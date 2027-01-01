import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AppDecisionDialogs } from "../AppDecisionDialogs";
import { appConfirm, appPrompt, appAlert, cancelAppDialogs } from "@/lib/app-dialogs";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";

function NestedRemoval() {
  const [show, setShow] = useState(true);
  return <MemoryRouter><AppDecisionDialogs /><main><h1>Paie</h1></main><Dialog open>
    <DialogContent><DialogTitle>Variables de paie</DialogTitle><DialogDescription>Réviser les variables.</DialogDescription>
      {show && <button onClick={async () => { if (await appConfirm("Valider la variable ?")) setShow(false); }}>Valider la variable</button>}
    </DialogContent></Dialog></MemoryRouter>;
}

it("garde un focus utilisable dans le dialogue parent si l’action confirmée disparaît", async () => {
  const user = userEvent.setup(); render(<NestedRemoval />);
  await user.click(screen.getByRole("button", { name: "Valider la variable" }));
  await user.click(await screen.findByRole("button", { name: "Confirmer" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Valider la variable" })).not.toBeInTheDocument());
  await waitFor(() => expect(screen.getByRole("dialog", { name: "Variables de paie" })).toContainElement(document.activeElement as HTMLElement));
});

afterEach(() => { cleanup(); cancelAppDialogs(); });

it("attend le motif, conserve la réponse et rend le focus sans fenêtre native", async () => {
  const user = userEvent.setup(); const saved = vi.fn();
  render(<MemoryRouter><AppDecisionDialogs /><button onClick={async () => { const reason = await appPrompt("Motif obligatoire", "Ancien motif"); if (reason?.trim()) saved(reason.trim()); }}>Rejeter</button></MemoryRouter>);
  const trigger = screen.getByRole("button", { name: "Rejeter" }); await user.click(trigger);
  const input = await screen.findByLabelText("Motif obligatoire"); expect(input).toHaveValue("Ancien motif"); expect(saved).not.toHaveBeenCalled();
  await user.clear(input); await user.type(input, "  Nouvelle justification  "); await user.click(screen.getByRole("button", { name: "Confirmer" }));
  await waitFor(() => expect(saved).toHaveBeenCalledWith("Nouvelle justification")); await waitFor(() => expect(trigger).toHaveFocus());
});

it("annuler un motif empêche l'écriture", async () => {
  const user = userEvent.setup(); const saved = vi.fn();
  render(<MemoryRouter><AppDecisionDialogs /><button onClick={async () => { const reason = await appPrompt("Motif du rejet"); if (reason?.trim()) saved(reason); }}>Rejeter</button></MemoryRouter>);
  await user.click(screen.getByRole("button", { name: "Rejeter" })); await screen.findByRole("dialog"); await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument()); expect(saved).not.toHaveBeenCalled();
});

it("sérialise les demandes et distingue annulation et confirmation", async () => {
  const user = userEvent.setup(); const completed = vi.fn();
  render(<MemoryRouter><AppDecisionDialogs /><button onClick={async () => { const confirmation = appConfirm("Supprimer la ligne ?"); const reason = appPrompt("Motif", "Initial"); completed(await confirmation, await reason); }}>Lancer</button></MemoryRouter>);
  await user.click(screen.getByRole("button", { name: "Lancer" })); await screen.findByRole("alertdialog");
  await user.click(screen.getByRole("button", { name: "Annuler" })); const input = await screen.findByLabelText("Motif");
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(); await user.clear(input); await user.type(input, "Justification"); await user.click(screen.getByRole("button", { name: "Confirmer" }));
  await waitFor(() => expect(completed).toHaveBeenCalledWith(false, "Justification"));
});

it("ferme l'information avant de poursuivre l'action", async () => {
  const user = userEvent.setup(); const completed = vi.fn();
  render(<MemoryRouter><AppDecisionDialogs /><button onClick={async () => { await appAlert("Import terminé."); completed(); }}>Importer</button></MemoryRouter>);
  await user.click(screen.getByRole("button", { name: "Importer" })); await screen.findByRole("dialog", { name: "Information" }); expect(completed).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Fermer" })); await waitFor(() => expect(completed).toHaveBeenCalledOnce());
});

it("retourne au bouton d'un dialogue parent après annulation d'un motif", async () => {
  const user = userEvent.setup();
  function Parent() { const [open, setOpen] = useState(false); return <><button onClick={() => setOpen(true)}>Ouvrir</button><Dialog open={open} onOpenChange={setOpen}><DialogContent><DialogTitle>Commande</DialogTitle><DialogDescription>Détail de commande.</DialogDescription><button onClick={async () => { await appPrompt("Motif de la commande"); }}>Motiver</button></DialogContent></Dialog></>; }
  render(<MemoryRouter><AppDecisionDialogs /><Parent /></MemoryRouter>); await user.click(screen.getByRole("button", { name: "Ouvrir" })); const trigger = screen.getByRole("button", { name: "Motiver" }); await user.click(trigger);
  await screen.findByLabelText("Motif de la commande"); await user.click(screen.getByRole("button", { name: "Annuler" })); await waitFor(() => expect(trigger).toHaveFocus());
  expect(screen.getByRole("dialog", { name: "Commande" })).toBeInTheDocument();
});
