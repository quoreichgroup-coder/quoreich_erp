import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const mocks = vi.hoisted(() => ({
  permissions: ["periods.close"] as string[],
  checks: [] as any[],
  evidence: [] as any[],
  locks: [] as any[],
  strict: true,
  close: vi.fn(),
  justify: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/use-my-access", () => ({ useMyAccess: () => ({ data: { permissions: mocks.permissions } }) }));
vi.mock("@/hooks/use-fiscal-calendar", () => ({
  useFiscalCalendar: () => ({ data: { years: [], periods: [], modules: [], locks: mocks.locks } }),
  useSetPeriodStatus: () => ({ mutate: mocks.close, isPending: false }),
}));
vi.mock("@/hooks/use-gl-controls", () => ({ useGlControlSettings: () => ({ data: { close_checklist_blocking: mocks.strict } }) }));
vi.mock("@/hooks/use-gl-close", () => ({
  useGlCloseChecklist: () => ({ data: mocks.checks, isPending: false, isError: false }),
  useGlCloseEvidence: () => ({ data: mocks.evidence }),
  useJustifyGlClose: () => ({ mutate: mocks.justify, isPending: false }),
}));

import { GlCloseCockpit } from "../GlCloseCockpit";

const check = (seq: number, code: string, status: string, blocking = false) =>
  ({ seq, code, label: "Contrôle " + code, status, blocking, issues: status === "pass" ? 0 : 1, detail: "détail " + code });
const view = () => render(<MemoryRouter><GlCloseCockpit /></MemoryRouter>);
const closeButton = () => screen.getByRole("button", { name: /Clôturer le grand livre/ });

beforeEach(() => {
  mocks.permissions = ["periods.close"]; mocks.evidence = []; mocks.locks = []; mocks.strict = true;
  mocks.checks = [check(1, "SUBLEDGERS", "pass"), check(4, "ANOMALIES", "pass")];
  mocks.close.mockReset(); mocks.justify.mockReset();
});
afterEach(cleanup);

describe("GlCloseCockpit (V364)", () => {
  it("clôture une période sans défaut par set_period_status du grand livre", () => {
    view();
    fireEvent.click(closeButton());
    expect(mocks.close).toHaveBeenCalledWith(expect.objectContaining({ module: "GL", status: "closed" }));
  });

  it("affiche un contrôle « info » sans demander de justification", () => {
    mocks.checks = [check(9, "PAYROLL", "info")];
    view();
    expect(screen.getAllByText("Information").length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /Justifier les exceptions/ })).toBeDisabled();
    expect(closeButton()).toBeEnabled();
  });

  it("refuse la clôture tant qu'un contrôle bloque", () => {
    mocks.checks = [check(3, "DRAFTS", "fail", true)];
    view();
    expect(closeButton()).toBeDisabled();
    expect(screen.getByText(/Traitez d'abord/)).toHaveTextContent("Contrôle DRAFTS");
  });

  it("demande une justification pour une exception, puis l'enregistre", () => {
    mocks.checks = [check(4, "ANOMALIES", "warning")];
    view();
    expect(closeButton()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /Justifier les exceptions/ }));
    fireEvent.change(screen.getByLabelText("Justification"), { target: { value: "  comptable unique  " } });
    fireEvent.click(screen.getByRole("button", { name: "Enregistrer" }));
    expect(mocks.justify.mock.calls[0][0]).toEqual(expect.objectContaining({ justification: "comptable unique" }));
  });

  it("sans le droit periods.close, rien n'est actionnable", () => {
    mocks.permissions = [];
    view();
    expect(closeButton()).toBeDisabled();
  });
});
