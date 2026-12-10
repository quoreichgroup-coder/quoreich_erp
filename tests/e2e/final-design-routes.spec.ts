import { readFileSync } from "node:fs";
import { test, expect, ALL_PERMISSIONS } from "./fixtures/test";

test.describe.configure({ mode: "parallel" });

const routes = [...readFileSync("src/App.tsx", "utf8").matchAll(/<Route path="([^"]+)"/g)]
  .map(match => match[1]).filter(path => !["/login", "/reset-password", "*"].includes(path));
const rules = JSON.parse(readFileSync("services/api/src/main/resources/module-access.json", "utf8"));
const permissions = [...ALL_PERMISSIONS, ...rules.flatMap((rule: { permissions: string[] }) => rule.permissions.map(prefix => `${prefix}view`))];

for (const [width, theme] of [[320, "light"], [390, "dark"], [768, "light"], [1440, "dark"]] as const) {
  test(`toutes les routes : ${width}px, ${theme}`, async ({ page }, info) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(theme => localStorage.setItem("qerp-theme", theme), theme);
    await page.route("**/rest/v1/rpc/my_access", route => route.fulfill({ json: { roles: ["admin"], permissions } }));
    await page.route("**/rest/v1/rpc/my_hr_self_service", route => route.fulfill({ json: { employee: null, types: [], requests: [], balances: [], to_approve: [] } }));
    const failures: { route: string; message: string }[] = [];
    let currentRoute = "";
    page.on("pageerror", error => failures.push({ route: currentRoute, message: error.message }));
    for (const route of routes) {
      currentRoute = route;
      await test.step(route, async () => {
        try {
          await page.goto(route, { waitUntil: "networkidle" });
          await expect(page.locator("h1:visible").first()).toBeVisible({ timeout: 5000 });
          const overflow = await page.evaluate(() => {
            const root = document.documentElement;
            const main = document.querySelector("main");
            return { document: root.scrollWidth - root.clientWidth, main: main ? main.scrollWidth - main.clientWidth : 0 };
          });
          if (overflow.document > 1 || overflow.main > 1) failures.push({ route, message: `Débordement ${JSON.stringify(overflow)}` });
          const unnamed = await page.locator("table:visible").evaluateAll(tables => tables.filter(table => !table.getAttribute("aria-label") && !table.getAttribute("aria-labelledby") && !table.querySelector("caption")).length);
          if (unnamed) failures.push({ route, message: `${unnamed} tableau(x) sans nom` });
          const fields = await page.locator('main input:not([type="hidden"]), main select, main textarea, main [role="combobox"]').evaluateAll(elements => elements.filter(element => {
            if (!element.getClientRects().length) return false;
            const control = element as HTMLInputElement;
            return !control.labels?.length && !element.getAttribute("aria-label") && !element.getAttribute("aria-labelledby");
          }).map(element => `${element.tagName} ${element.getAttribute("placeholder") || element.id || element.getAttribute("type") || ""}`));
          if (fields.length) failures.push({ route, message: `Champs sans libellé : ${fields.join(", ")}` });
          if (["/", "/journal/transactions", "/hr/settings", "/docs"].includes(route)) {
            await page.screenshot({ path: info.outputPath(`${route.replaceAll("/", "_") || "home"}.png`), fullPage: true });
          }
        } catch (error) { failures.push({ route, message: String(error).slice(0, 650) }); }
      });
    }
    await info.attach("routes", { body: JSON.stringify({ width, theme, routes: routes.length, failures }, null, 2), contentType: "application/json" });
    expect(failures).toEqual([]);
  });
}
