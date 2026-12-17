import { test, expect, ALL_PERMISSIONS, type Page } from "./fixtures/test";

const project = {
  id: "project-design-1", project_code: "PROJET-DESIGN", name: "Extension du site industriel",
  status: "active", customer_id: null, project_manager: "Mariam Diallo", department: "Opérations",
  start_date: "2026-01-01", end_date: "2026-12-31", completion_pct: 25, analytic_value_id: "section-1",
};

test.beforeEach(async ({ page }) => {
  await page.route("**/rest/v1/rpc/my_access", route => route.fulfill({ json: {
    roles: ["admin"], permissions: [...ALL_PERMISSIONS, "projects.manage", "projects.close", "projects.budget",
      "expenses.submit", "expenses.manage", "expenses.view_all", "expenses.export", "hr.payroll_settings"],
  } }));
  await page.route("**/rest/v1/projects?*", route => route.fulfill({ json: [project] }));
  await page.route("**/rest/v1/rpc/project_financials", route => route.fulfill({ json: [{
    project_id: project.id, budget_costs: 100000, actual_costs: 15000, committed: 10000, actual_revenue: 30000, budget_revenue: 150000,
  }] }));
  await page.route("**/rest/v1/project_settings?*", route => route.fulfill({ json: {
    project_axis_id: "axis-1", include_requisitions_in_commitments: false,
  } }));
});

async function contained(page: Page) {
  expect(await page.locator("main").evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
}

test("les sélecteurs projet et les cartes de frais restent contenus à 320 px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  for (const path of ["/projects/transactions", "/expenses/reporting", "/expenses/control"]) {
    await page.goto(path);
    await expect(page.locator("main h1")).toBeVisible();
    if (path === "/projects/transactions") await expect(page.getByTestId("project-budget")).toBeVisible();
    else if (path === "/expenses/control") await expect(page.getByTestId("expense-decisions")).toBeVisible();
    else await expect(page.getByRole("table", { name: "Répartition des dépenses", exact: true }).first()).toBeVisible();
    await contained(page);
  }
  await page.goto("/projects/settings");
  await expect(page.getByRole("checkbox", { name: "Compter dans l'engagé les demandes d'achat approuvées non encore commandées", exact: true })).toBeVisible();
});

test("les onglets RH et opérations annoncent leur panneau et répondent aux flèches", async ({ page }) => {
  for (const [path, name] of [
    ["/hr/settings", "Paramètres RH / Paie"],
    ["/budget/master-data", "Données de base du budget"],
    ["/expenses/transactions", "Transactions des notes de frais"],
  ] as const) {
    await page.setViewportSize({ width: 320, height: 900 });
    await page.goto(path);
    const tabs = page.getByRole("tablist", { name, exact: true });
    await expect(tabs).toBeVisible();
    await tabs.getByRole("tab").first().focus();
    await page.keyboard.press("ArrowRight");
    await expect(tabs.getByRole("tab").nth(1)).toHaveAttribute("aria-selected", "true");
    const panelId = await tabs.getByRole("tab").nth(1).getAttribute("aria-controls");
    await expect(page.locator(`[id="${panelId}"]`)).toBeVisible();
    await contained(page);
  }
});

test("la fiche projet reste sur une colonne mobile et conserve ses saisies au redimensionnement", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto("/projects/master-data");
  const opener = page.getByRole("button", { name: "Nouveau projet", exact: true });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Nouveau projet", exact: true });
  await dialog.getByLabel("Code *", { exact: true }).fill("CHANTIER-02");
  await dialog.getByLabel("Intitulé *", { exact: true }).fill("Réhabilitation du bâtiment administratif");
  expect(await dialog.locator("#pj-code").evaluate(element =>
    getComputedStyle(element.parentElement!.parentElement!).gridTemplateColumns.split(" ").length)).toBe(1);
  for (const width of [390, 768, 1440, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(dialog.getByLabel("Intitulé *", { exact: true })).toHaveValue("Réhabilitation du bâtiment administratif");
    expect(await dialog.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    await contained(page);
  }
  await dialog.getByRole("button", { name: "Annuler", exact: true }).click();
  await expect(opener).toBeFocused();
  const reference = page.getByRole("table", { name: "Projets", exact: true }).getByRole("button", { name: project.project_code, exact: true });
  await reference.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: `Projet ${project.project_code}`, exact: true })).toBeVisible();
});

test("les lignes de frais gardent les montants et le brouillon dans un formulaire mobile nommé", async ({ page }) => {
  await page.route("**/rest/v1/employees?*", route => route.fulfill({ json: [{
    id: "employee-design-1", matricule: "EMP-01", first_name: "Mariam", last_name: "Diallo", status: "active",
  }] }));
  await page.route("**/rest/v1/expense_categories?*", route => route.fulfill({ json: [{
    id: "expense-category-1", code: "MISSION", name: "Frais de mission", gl_account_id: "account-1",
    is_active: true, default_tax_code_id: null, receipt_required_above: null, max_amount_per_line: null,
  }] }));
  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto("/expenses/transactions");
  const opener = page.getByRole("button", { name: "Nouvelle note de frais", exact: true });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Nouvelle note de frais", exact: true });
  await dialog.getByLabel("Salarié *", { exact: true }).selectOption("employee-design-1");
  await dialog.getByLabel(/Objet \(mission/).fill("Mission de contrôle des installations");
  await dialog.getByLabel("Catégorie ligne 1", { exact: true }).selectOption("expense-category-1");
  await dialog.getByLabel("Montant TTC ligne 1", { exact: true }).fill("12345");
  await dialog.getByLabel("Libellé ligne 1", { exact: true }).fill("Transport et hébergement");
  await dialog.getByRole("button", { name: "Ajouter une ligne", exact: true }).click();
  await expect(dialog.getByTestId("expense-line-form")).toHaveCount(2);
  for (const width of [320, 390, 768, 1440, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(dialog.getByLabel("Montant TTC ligne 1", { exact: true })).toHaveValue("12345");
    expect((await dialog.getByTestId("expense-total").innerText()).replace(/\s/g, "")).toBe("12345");
    expect(await dialog.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  }
  await dialog.getByRole("button", { name: "Annuler", exact: true }).click();
  await expect(opener).toBeFocused();
});

test("le motif de suspension attend la confirmation et conserve la garde trim", async ({ page }) => {
  const mutations: unknown[] = [];
  const nativeDialogs: string[] = [];
  page.on("dialog", async dialog => { nativeDialogs.push(dialog.type()); await dialog.dismiss(); });
  await page.route("**/rest/v1/rpc/project_set_status", route => {
    mutations.push(route.request().postDataJSON());
    return route.fulfill({ json: null });
  });
  await page.goto("/projects/transactions");
  const opener = page.getByRole("button", { name: "Suspendre", exact: true });
  await opener.click();
  let prompt = page.getByRole("dialog", { name: "Compléter l’action", exact: true });
  await expect(prompt).toBeVisible();
  expect(mutations).toHaveLength(0);
  await prompt.locator("#app-dialog-answer").fill("   ");
  await prompt.getByRole("button", { name: "Confirmer", exact: true }).click();
  await expect(prompt).toBeHidden();
  expect(mutations).toHaveLength(0);
  await expect(opener).toBeFocused();
  await opener.click();
  prompt = page.getByRole("dialog", { name: "Compléter l’action", exact: true });
  await prompt.locator("#app-dialog-answer").fill("  Attente de livraison des équipements  ");
  await prompt.getByRole("button", { name: "Confirmer", exact: true }).click();
  await expect.poll(() => mutations.length).toBe(1);
  expect(mutations[0]).toEqual({ _project: project.id, _status: "on_hold", _reason: "Attente de livraison des équipements" });
  expect(nativeDialogs).toEqual([]);
});

test("le registre de paie ne révèle pas les montants masqués dans le contenu ni les noms accessibles", async ({ page }) => {
  await page.route("**/rest/v1/rpc/my_access", route => route.fulfill({ json: {
    roles: ["admin"], permissions: ALL_PERMISSIONS.filter(permission => permission !== "hr.view_sensitive"),
  } }));
  await page.route("**/rest/v1/rpc/list_payroll_runs", route => route.fulfill({ json: [{
    id: "payroll-design-1", period: "2026-11", pay_date: "2026-11-30", status: "draft", employee_count: 1,
    gross_total: 971234567, net_total: 871234567, deductions_total: 100000000, taxes_total: 0,
    employer_charges_total: 0, payroll_currency_code: "XOF", created_at: "2026-11-01T08:00:00Z",
  }] }));
  await page.goto("/hr/payroll");
  const table = page.getByRole("table", { name: "Cycles de paie", exact: true });
  await expect(table.getByRole("row").filter({ hasText: "2026-11" })).toBeVisible();
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const visibleAndAccessible = await page.locator("main").evaluate(element => [
      element.textContent, ...Array.from(element.querySelectorAll("[title], [aria-label]")).flatMap(node => [node.getAttribute("title"), node.getAttribute("aria-label")]),
    ].join(" ").replace(/\s/g, ""));
    expect(visibleAndAccessible).not.toContain("971234567");
    expect(visibleAndAccessible).not.toContain("871234567");
    await contained(page);
  }
});
