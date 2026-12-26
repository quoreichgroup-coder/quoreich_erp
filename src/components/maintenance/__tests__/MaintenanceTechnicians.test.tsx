import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { MyWork, TechnicianHoursReport } from "../MaintenanceTechnicians";
import { ConfirmDialog } from "../orders/OrderDialogs";
import type { MaintenanceOrder } from "@/lib/maintenance";

const read = vi.hoisted(() => ({ result: {} as Record<string, unknown>, calls: [] as unknown[] }));
vi.mock("@/hooks/use-maintenance", () => ({
  useMaintenanceRead: (_t: string, action: string, data: unknown) => { read.calls.push([action, data]); return read.result; },
  useMaintenanceMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useMaintenanceSetup: () => ({ data: undefined }), useMaintenanceOrder: () => ({ data: undefined }),
  maintenanceErrorMessage: (e: unknown) => String(e),
}));
beforeEach(() => { read.calls = []; });

it("Mes travaux vide : explique qui affecte, sans liste ni coût", () => {
  read.result = { data: { items: [] }, isPending: false };
  render(<MyWork tenantId="t" onOpenOrder={() => {}} />);
  expect(read.calls[0]).toEqual(["read_my_work", undefined]);
  expect(screen.getByText(/Aucun travail ne vous est affecté/)).toBeInTheDocument();
});

it("heures par technicien : temps non rattaché signalé, export soumis au droit", () => {
  read.result = { data: { months: 6, today: "2026-12-22", totals: [3, 2],
    points: [{ month: "2026-11", from: "2026-11-01", to: "2026-11-30", partial: false }, { month: "2026-12", from: "2026-12-01", to: "2026-12-22", partial: true }],
    technicians: [{ technician_id: "u1", name: "Awa", attributed: true, hours: [2, 2], total: 4 },
      { technician_id: null, name: "Équipe de nuit", attributed: false, hours: [1, 0], total: 1 }] }, isPending: false };
  render(<TechnicianHoursReport tenantId="t" canExport={false} />);
  expect(read.calls[0]).toEqual(["read_technician_hours", { months: 6 }]);
  expect(screen.getByText("Équipe de nuit (non rattaché)")).toBeInTheDocument();
  expect(screen.getByText(/temps saisi avant le suivi par technicien/)).toBeInTheDocument();
  for (const b of screen.getAllByRole("button", { name: /Heures par technicien/ })) expect(b).toBeDisabled();
});

const order = (assigned: string | null) => ({
  id: "o1", version: 3, number: "OT-1", status: "in_progress", confirmations: [],
  operations: [{ id: "op1", seq: 10, description: "Démonter", planned_hours: 2, actual_hours: 0, assigned_to: assigned }],
}) as unknown as MaintenanceOrder;
const people = [{ id: "me", name: "Awa" }, { id: "u2", name: "Issa" }];

it("saisie du temps : un collègue choisi part en technician_id, moi par défaut n'envoie rien", () => {
  const submit = vi.fn();
  render(<ConfirmDialog order={order(null)} busy={false} onClose={() => {}} onSubmit={submit} me="me" people={people} />);
  fireEvent.change(screen.getByLabelText(/Durée réelle/), { target: { value: "2" } });
  fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
  expect(submit.mock.calls[0][0]).not.toHaveProperty("technician_id");
  fireEvent.change(screen.getByLabelText("Personne qui a travaillé"), { target: { value: "u2" } });
  fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
  expect(submit.mock.calls[1][0]).toMatchObject({ technician_id: "u2", operation_id: "op1" });
});

it("réglage « seul l'affecté » : la personne est imposée et le choix bloqué", () => {
  render(<ConfirmDialog order={order("u2")} busy={false} onClose={() => {}} onSubmit={() => {}} me="me" people={people} assigneeOnly />);
  expect(screen.getByLabelText("Personne qui a travaillé")).toHaveValue("u2");
  expect(screen.getByLabelText("Personne qui a travaillé")).toBeDisabled();
  expect(screen.getByText(/seul le temps de la personne affectée/)).toBeInTheDocument();
});

it("confirmation : l'affecté est proposé, choisi par matricule et poste, sans nom à taper", () => {
  const submit = vi.fn();
  const list = [{ id: "me", name: "Awa", matricule: "M-001", work_centers: [{ id: "mec", code: "MEC", name: "Mécanique" }] },
    { id: "e9", name: "Salif", matricule: "M-014", work_centers: [{ id: "ele", code: "ELE", name: "Électricité" }] }];
  const o = order("e9"); o.operations[0].work_center_id = "ele";
  render(<ConfirmDialog order={o} busy={false} onClose={() => {}} onSubmit={submit} me="me" people={list} />);
  const choice = screen.getByLabelText("Personne qui a travaillé");
  expect(choice).toHaveValue("e9");
  expect(screen.getByRole("group", { name: "Techniciens du poste ELE" })).toHaveTextContent("M-014 · Salif · ELE");
  expect(screen.getByRole("group", { name: "Autres techniciens" })).toHaveTextContent("M-001 · Awa (Moi) · MEC");
  fireEvent.change(screen.getByLabelText(/Durée réelle/), { target: { value: "2" } });
  fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
  expect(submit.mock.calls[0][0]).toMatchObject({ technician_id: "e9" });
  expect(submit.mock.calls[0][0]).not.toHaveProperty("technician_name");
});
