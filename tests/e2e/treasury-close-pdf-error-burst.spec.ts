/**
 * E2E — Multiple consecutive PDF generation failures must:
 *   - keep surfacing a clear localized toast (no silent failure);
 *   - de-duplicate / cap stacked toasts (no excessive duplicates);
 *   - keep the history table and per-row buttons fully operational.
 */
import { test, expect, type Route } from "./fixtures/test";

const PORT = process.env.PORT ?? "8080";
const BASE = `http://localhost:${PORT}`;
const PERIOD = "2025-05";

test("Treasury close — repeated PDF failures keep UI usable and avoid excessive toast duplication", async ({ page }) => {
  await page.route(/treasury_close_history_view/, async (route: Route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([
        {
          id: "00000000-0000-0000-0000-000000000010",
          period: PERIOD,
          status: "completed",
          total_balance: 500000,
          accounts_count: 1,
          reconciliations_count: 0,
          error_message: null,
          closed_by: "tester",
          closed_at: "2025-05-31T18:00:00Z",
          closed_by_name: "Tester",
        },
      ]),
    });
  });

  await page.addInitScript(() => {
    const OriginalBlob = window.Blob;
    let failedAttempts = 0;
    Object.defineProperty(window, "pdfFailureAttempts", { get: () => failedAttempts });
    window.Blob = class extends OriginalBlob {
      constructor(parts?: BlobPart[], opts?: BlobPropertyBag) {
        if (opts?.type === "application/pdf") {
          failedAttempts++;
          throw new Error("synthetic Blob failure for PDF export");
        }
        super(parts, opts);
      }
    };
  });

  // Fenêtre haute : le message d'erreur, ancré en bas à droite, ne doit pas recouvrir le bouton PDF de l'historique
  // pendant la rafale (sinon les clics suivants atteignent le message, pas le bouton).
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.goto(`${BASE}/treasury/control`, { waitUntil: "domcontentloaded" });
  await page.getByRole("tab", { name: /Clôture de période/i }).click();

  const reportBtn = page.getByTestId(`treasury-close-report-${PERIOD}`);
  await expect(reportBtn).toBeVisible();

  const toast = page.getByText("Impossible de générer le rapport PDF", { exact: true });
  // Enchaîner les clics avant que le premier message puisse s'effacer.
  // Cinq déclenchements rapprochés sur le bouton lui-même : la notification d'échec peut recouvrir
  // sa position à l'écran, et un clic par coordonnées tomberait alors sur la notification.
  for (let i = 0; i < 5; i++) await reportBtn.dispatchEvent("click");
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "pdfFailureAttempts"))).toBe(5);
  await expect(toast).toHaveCount(1);
  await expect(toast).toBeVisible();

  // History + button remain operational after the burst.
  await expect(page.getByTestId("treasury-close-history")).toBeVisible();
  await expect(reportBtn).toBeEnabled();
  await reportBtn.click();
  await expect(page.getByTestId(`treasury-close-row-${PERIOD}`)).toBeVisible();
});
