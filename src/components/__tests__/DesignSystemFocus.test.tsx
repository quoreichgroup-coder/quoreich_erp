import { useState } from "react";
import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";
import { Table, TableBody, TableRow, TableCell } from "../ui/table";
import { restoreFocus } from "@/lib/focus-return";

afterEach(cleanup);

it("utilise le dialogue encore ouvert quand l’initiateur est absent ou désactivé", () => {
  render(<><main aria-hidden="true"><h1>Paie</h1></main><div role="dialog" data-state="open" tabIndex={-1}><button disabled>Valider</button></div></>);
  const disabled = screen.getByRole("button");
  expect(restoreFocus(disabled, null)).toBe(true);
  expect(screen.getByRole("dialog")).toHaveFocus();
});

function Controlled({ disappear = false }: { disappear?: boolean }) {
  const [open, setOpen] = useState(false);
  const [finished, setFinished] = useState(false);
  return <main><h1 tabIndex={-1}>Demandes</h1>{!finished && <button onClick={() => setOpen(true)}>Ouvrir</button>}
    <Dialog open={open} onOpenChange={setOpen}><DialogContent>
      <DialogTitle>Modifier la demande</DialogTitle><DialogDescription>Informations de la demande.</DialogDescription>
      <input aria-label="Objet" /><button onClick={() => { setFinished(disappear); setOpen(false); }}>Terminer</button>
    </DialogContent></Dialog>
  </main>;
}

it("rend le focus à l'initiateur d'un dialogue contrôlé sans Trigger ni référence explicite", async () => {
  const user = userEvent.setup(); render(<Controlled />);
  const trigger = screen.getByRole("button", { name: "Ouvrir" }); await user.click(trigger);
  await user.keyboard("{Escape}"); await waitFor(() => expect(trigger).toHaveFocus());
});

it("revient à un titre stable si l'initiateur disparaît au succès", async () => {
  const user = userEvent.setup(); render(<Controlled disappear />);
  await user.click(screen.getByRole("button", { name: "Ouvrir" }));
  await user.click(screen.getByRole("button", { name: "Terminer" }));
  await waitFor(() => expect(screen.getByRole("heading", { name: "Demandes" })).toHaveFocus());
});

it("donne un accès clavier nommé au défilement des tableaux complexes", () => {
  render(<Table aria-label="Balance générale"><TableBody><TableRow><TableCell>401</TableCell></TableRow></TableBody></Table>);
  const region = screen.getByRole("region", { name: "Défilement du tableau : Balance générale" });
  expect(region).not.toHaveAttribute("tabindex");
  Object.defineProperties(region, { clientWidth: { value: 320 }, scrollWidth: { value: 600, configurable: true } });
  fireEvent.resize(window);
  expect(region).toHaveAttribute("tabindex", "0");
  Object.defineProperty(region, "scrollWidth", { value: 320 });
  fireEvent.resize(window);
  expect(region).not.toHaveAttribute("tabindex");
  expect(screen.getByRole("table", { name: "Balance générale" })).toBeInTheDocument();
});
