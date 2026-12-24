import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import { OrderDepthSettingsCard, OrderTree } from "../orders/OrderTree";
import type { MaintenanceOrder, MaintenanceSetup } from "@/lib/maintenance";

const io = vi.hoisted(() => ({ results: {} as Record<string, unknown>, reads: [] as unknown[][],
  run: null as unknown as import("vitest").Mock<(action: string, data: unknown, done?: string) => Promise<unknown>>,
  orders: [] as unknown[] }));
vi.mock("@/hooks/use-maintenance", () => ({
  useMaintenanceRead: (_t: string, action: string, data: unknown) => { io.reads.push([action, data]); return { data: io.results[action], isPending: false }; },
  useMaintenanceOrderList: () => ({ data: { rows: io.orders, total: io.orders.length, limit: 500 } }),
  useMaintenanceRun: () => ({ run: io.run, busy: false }),
  useMaintenanceMutation: () => ({ mutateAsync: (v: { action: string; data: unknown }) => io.run(v.action, v.data), isPending: false }),
  maintenanceErrorMessage: (e: unknown) => String(e),
}));
beforeEach(() => { io.reads = []; io.results = {}; io.orders = []; io.run = vi.fn().mockResolvedValue({}); });

const order = (over: Record<string, unknown> = {}) => ({ id: "o1", version: 4, number: "OT-2026-0002", title: "Révision", status: "released", order_type: "corrective",
  priority: "high", equipment_id: "e1", equipment_code: "EQ-0001", equipment_name: "Pompe", planned_start: "2026-12-20T08:00:00Z", parent_id: null,
  financially_closed_at: null, extra: { planned_end: "2026-12-24T16:00:00Z" }, ...over }) as unknown as MaintenanceOrder;
const child = (over: Record<string, unknown> = {}) => ({ id: "o2", number: "OT-2026-0003", title: "Dépose moteur", status: "in_progress", order_type: "corrective",
  equipment_code: "EQ-0001", planned_start: "2026-12-21", planned_end: "2026-12-22", financially_closed_at: null, version: 2, children: 1, actual_total: 65000, ...over });
const tree = (over: Record<string, unknown> = {}) => ({ id: "o1", level: 1, max_depth: 3, parent: null, children: [child()], descendants: 2, open_descendants: 2,
  tree_costs: { orders: 3, planned_total: 900000, actual_total: 130000 }, ...over });
const setup = (rights: string[], settings: Record<string, unknown> = {}) => ({
  permissions: Object.fromEntries(rights.map((r) => [`maintenance.${r}`, true])), settings: { version: 7, ...settings },
  equipment: [{ id: "e1", code: "EQ-0001", name: "Pompe" }, { id: "e2", code: "EQ-0002", name: "Moteur" }],
}) as unknown as MaintenanceSetup;
const mount = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

it("ordre supérieur : sous-ordres, coût de l'intervention complète, rappel des sous-ordres ouverts", () => {
  io.results.read_order_tree = tree();
  mount(<OrderTree tenantId="t" setup={setup(["plan", "reports"])} order={order()} />);
  expect(io.reads[0]).toEqual(["read_order_tree", { id: "o1" }]);
  expect(screen.getByTestId("eam-order-parent")).toHaveTextContent("Ordre supérieur : Aucun");
  const rows = within(screen.getByRole("table", { name: "Sous-ordres" })).getAllByRole("row");
  expect(rows).toHaveLength(2);
  expect(rows[1]).toHaveTextContent("OT-2026-0003");
  expect(rows[1]).toHaveTextContent("1 sous-ordre(s) en dessous");
  expect(rows[1]).toHaveTextContent(/65\s000/);
  expect(screen.getByRole("link", { name: "Ouvrir le sous-ordre OT-2026-0003" })).toHaveAttribute("href", "/?tab=orders&order=o2");
  expect(screen.getByTestId("eam-order-tree-cost")).toHaveTextContent(/Coût de l'intervention complète : 130\s000/);
  expect(screen.getByTestId("eam-order-tree-cost")).toHaveTextContent("3 ordres, chacun compté une fois");
  expect(screen.getByTestId("eam-order-tree-open")).toHaveTextContent("2 sous-ordre(s) encore ouvert(s)");
});

it("sans le droit des rapports : aucun montant, ni colonne ni cumul", () => {
  io.results.read_order_tree = tree({ children: [child({ actual_total: null })], tree_costs: null });
  mount(<OrderTree tenantId="t" setup={setup(["plan"])} order={order()} />);
  expect(screen.queryByRole("columnheader", { name: "Coût réel" })).toBeNull();
  expect(screen.queryByTestId("eam-order-tree-cost")).toBeNull();
});

it("ordre isolé sans droit de planifier : la section n'apparaît pas", () => {
  io.results.read_order_tree = tree({ children: [], descendants: 0, open_descendants: 0 });
  const { container } = mount(<OrderTree tenantId="t" setup={setup(["execute"])} order={order()} />);
  expect(container).toBeEmptyDOMElement();
});

it("création d'un sous-ordre : équipement, priorité et dates de l'ordre supérieur repris", async () => {
  io.results.read_order_tree = tree({ children: [] });
  mount(<OrderTree tenantId="t" setup={setup(["plan"])} order={order()} />);
  fireEvent.click(screen.getByRole("button", { name: "Créer un sous-ordre" }));
  const dialog = screen.getByRole("dialog", { name: "Sous-ordre de OT-2026-0002" });
  expect(within(dialog).getByLabelText("Équipement")).toHaveValue("e1");
  expect(within(dialog).getByLabelText("Début prévu")).toHaveValue("2026-12-20");
  expect(within(dialog).getByLabelText("Fin prévue")).toHaveValue("2026-12-24");
  const save = within(dialog).getByRole("button", { name: "Enregistrer" });
  expect(save).toBeDisabled();
  fireEvent.change(within(dialog).getByLabelText("Objet du sous-ordre *"), { target: { value: " Dépose du moteur " } });
  fireEvent.change(within(dialog).getByLabelText("Équipement"), { target: { value: "e2" } });
  fireEvent.change(within(dialog).getByLabelText("Fin prévue"), { target: { value: "2026-12-19" } });
  expect(within(dialog).getByRole("alert")).toHaveTextContent("La fin prévue précède le début prévu.");
  expect(save).toBeDisabled();
  fireEvent.change(within(dialog).getByLabelText("Fin prévue"), { target: { value: "2026-12-22" } });
  fireEvent.click(save);
  expect(io.run.mock.calls[0]).toEqual(["create_sub_order", { parent_id: "o1", title: "Dépose du moteur", equipment_id: "e2", order_type: "corrective",
    priority: "high", planned_start: "2026-12-20", planned_end: "2026-12-22", description: null }]);
});

it("rattachement : seuls les ordres ouverts hors de sa descendance, motif obligatoire", () => {
  io.results.read_order_tree = tree({ children: [] });
  io.orders = [{ id: "o1", number: "OT-2026-0002", title: "Révision", status: "released", equipment_code: "EQ-0001", parent_id: null },
    { id: "o5", number: "OT-2026-0006", title: "Arrêt annuel", status: "in_progress", equipment_code: "EQ-0009", parent_id: null },
    { id: "o6", number: "OT-2026-0007", title: "Sous lui", status: "draft", equipment_code: "EQ-0001", parent_id: "o1" }];
  mount(<OrderTree tenantId="t" setup={setup(["plan"])} order={order()} />);
  fireEvent.click(screen.getByRole("button", { name: "Rattacher à un ordre supérieur" }));
  const dialog = screen.getByRole("dialog");
  const select = within(dialog).getByLabelText("Ordre supérieur");
  expect(within(select).getAllByRole("option").map((o) => o.textContent)).toEqual(["—", "OT-2026-0006 — Arrêt annuel (EQ-0009)"]);
  const confirm = within(dialog).getByRole("button", { name: "Confirmer" });
  fireEvent.change(select, { target: { value: "o5" } });
  expect(confirm).toBeDisabled();
  fireEvent.change(within(dialog).getByLabelText("Motif *"), { target: { value: " Travaux de l'arrêt " } });
  fireEvent.click(confirm);
  expect(io.run.mock.calls[0]).toEqual(["set_order_parent", { id: "o1", expected_version: 4, parent_id: "o5", reason: "Travaux de l'arrêt" }]);
});

it("sous-ordre : lien vers l'ordre supérieur et détachement avec motif", () => {
  io.results.read_order_tree = tree({ id: "o2", level: 2, parent: { id: "o1", number: "OT-2026-0002", title: "Révision", status: "released" }, children: [],
    descendants: 0, open_descendants: 0, tree_costs: { orders: 1, planned_total: 0, actual_total: 0 } });
  mount(<OrderTree tenantId="t" setup={setup(["plan"])} order={order({ id: "o2", number: "OT-2026-0003", parent_id: "o1" })} />);
  expect(screen.getByRole("link", { name: "Ouvrir l'ordre supérieur OT-2026-0002" })).toHaveAttribute("href", "/?tab=orders&order=o1");
  expect(screen.queryByRole("button", { name: "Rattacher à un ordre supérieur" })).toBeNull();
  expect(screen.queryByTestId("eam-order-tree-cost")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Détacher" }));
  const dialog = screen.getByRole("dialog", { name: "Détacher OT-2026-0003 de OT-2026-0002" });
  fireEvent.change(within(dialog).getByLabelText("Motif *"), { target: { value: "Erreur de rattachement" } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Confirmer" }));
  expect(io.run.mock.calls[0]).toEqual(["set_order_parent", { id: "o2", expected_version: 4, parent_id: null, reason: "Erreur de rattachement" }]);
});

it("dernier niveau admis et sous-ordres désactivés : l'écran dit pourquoi", () => {
  io.results.read_order_tree = tree({ level: 3, children: [] });
  const { unmount } = mount(<OrderTree tenantId="t" setup={setup(["plan"])} order={order({ parent_id: "p" })} />);
  expect(screen.getByText("Nombre de niveaux admis atteint (3).")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Créer un sous-ordre" })).toBeNull();
  unmount();
  io.results.read_order_tree = tree({ max_depth: 1, children: [] });
  mount(<OrderTree tenantId="t" setup={setup(["plan"])} order={order()} />);
  expect(screen.getByText("Les sous-ordres sont désactivés dans les paramètres.")).toBeInTheDocument();
});

it("paramètre : niveaux admis de 1 à 5, enregistré avec la version", async () => {
  mount(<OrderDepthSettingsCard tenantId="t" setup={setup(["settings"], { order_max_depth: 3 })} />);
  const field = screen.getByLabelText("Niveaux d'ordres admis");
  const save = screen.getByRole("button", { name: "Enregistrer les niveaux" });
  expect(field).toHaveValue("3");
  expect(save).toBeDisabled();
  fireEvent.change(field, { target: { value: "6" } });
  expect(screen.getByText("Un nombre entier de 1 à 5.")).toBeInTheDocument();
  expect(save).toBeDisabled();
  fireEvent.change(field, { target: { value: "1" } });
  fireEvent.click(save);
  expect(io.run.mock.calls[0].slice(0, 2)).toEqual(["save_settings", { order_max_depth: 1, expected_version: 7 }]);
});

it("paramètre : lecture seule sans le droit des paramètres", () => {
  mount(<OrderDepthSettingsCard tenantId="t" setup={setup(["plan"])} />);
  expect(screen.getByLabelText("Niveaux d'ordres admis")).toBeDisabled();
});
