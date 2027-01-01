import { fakeSessionStorageState } from "./fixtures/session";
import { test, expect, type Page } from "./fixtures/test";

// Ces écrans s'adressent à un visiteur : connecté, /login renvoie à l'accueil.
test.use({ storageState: { cookies: [], origins: [] } });

async function contained(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  for (const input of await page.locator("main input").all()) {
    const box = await input.boundingBox();
    expect(box!.width).toBeGreaterThan(150);
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
}

for (const theme of ["light", "dark"] as const) {
  test(`${theme} : connexion, inscription et récupération restent lisibles du téléphone au bureau`, async ({ page }, info) => {
    test.setTimeout(90_000);
    await page.emulateMedia({ colorScheme: theme });
    await page.goto("/login");
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: width < 768 ? 740 : 900 });
      await expect(page.getByRole("heading", { name: "Connexion", exact: true })).toBeVisible();
      await contained(page);
      if (width === 390 || width === 1440) await page.screenshot({ path: info.outputPath(`${theme}-login-${width}.png`), fullPage: true });
      await page.getByRole("button", { name: "Créer un compte", exact: true }).click();
      await expect(page.getByLabel("Nom complet")).toBeVisible();
      await contained(page);
      if (width === 390 || width === 1440) await page.screenshot({ path: info.outputPath(`${theme}-signup-${width}.png`), fullPage: true });
      await page.getByRole("button", { name: "Se connecter", exact: true }).click();
      await page.getByRole("button", { name: "Mot de passe oublié ?", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Mot de passe oublié", exact: true })).toBeVisible();
      await contained(page);
      await page.getByRole("button", { name: "Se connecter", exact: true }).click();
    }
  });
}

test("les préférences restent accessibles au clavier et se retrouvent dans l’application", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 740 });
  await page.goto("/login");
  await page.getByLabel("Email professionnel").fill("aicha@example.test");
  await page.getByLabel("Mot de passe", { exact: true }).fill("password-123");
  const trigger = page.getByRole("button", { name: "Apparence", exact: true });
  await trigger.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("radio", { name: "Sombre", exact: true }).click();
  await page.screenshot({ path: info.outputPath("appearance-dark-mobile.png"), fullPage: true });
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(page.getByLabel("Mot de passe", { exact: true })).toHaveValue("password-123");
  await page.evaluate(items => items.forEach(({ name, value }) => localStorage.setItem(name, value)),
    fakeSessionStorageState("http://localhost").origins[0].localStorage);
  await page.goto("/procurement/transactions");
  const account = page.getByRole("button", { name: "Compte utilisateur", exact: true });
  await account.click();
  await page.getByRole("menuitem", { name: "Apparence", exact: true }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("radio", { name: "Sombre", exact: true })).toBeChecked();
  await dialog.getByRole("radio", { name: "Clair", exact: true }).click();
  await dialog.getByRole("button", { name: "Terminer", exact: true }).click();
  await expect(account).toBeFocused();
  await expect(page.locator("html")).toHaveClass(/light/);
  await account.click();
  await expect(page.getByRole("menuitem", { name: "Déconnexion", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/light/);
});

test("le thème appareil réagit à un changement du système et le formulaire reste utilisable en paysage", async ({ page }, info) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/login");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.setViewportSize({ width: 667, height: 375 });
  await page.getByRole("button", { name: "Créer un compte", exact: true }).click();
  await page.getByLabel("Nom complet").fill("Aïcha Diallo");
  await page.getByLabel("Mot de passe", { exact: true }).fill("password-123");
  await page.getByRole("button", { name: "Afficher le mot de passe", exact: true }).click();
  await expect(page.getByLabel("Mot de passe", { exact: true })).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Créer le compte", exact: true }).scrollIntoViewIfNeeded();
  await expect(page.getByRole("button", { name: "Créer le compte", exact: true })).toBeInViewport();
  await contained(page);
  await page.screenshot({ path: info.outputPath("signup-dark-landscape.png"), fullPage: true });
  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).toHaveClass(/light/);
});

test("la réinitialisation utilise la même identité et reste contenue à 320 px", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/reset-password");
  await expect(page.getByRole("heading", { name: "Lien de récupération indisponible" })).toBeVisible();
  await expect(page.getByRole("img", { name: "QERP", exact: true })).toBeVisible();
  await contained(page);
  await expect(page.getByRole("link", { name: "Demander un nouveau lien" })).toHaveAttribute("href", "/login?mode=forgot");
  // Une adresse bricolée, sans jeton, n'ouvre pas le formulaire.
  await page.goto("/login");
  await page.goto("/reset-password#type=recovery");
  await expect(page.getByRole("heading", { name: "Lien de récupération indisponible" })).toBeVisible();
  await page.goto("/login");
  await page.goto(recoveryLink());
  await expect(page.getByRole("heading", { name: "Nouveau mot de passe", exact: true })).toBeVisible();
  await expect(page.getByLabel("Confirmer le mot de passe", { exact: true })).toBeVisible();
  await contained(page);
});

test("les erreurs et boutons principaux gardent un contraste lisible dans les deux thèmes", async ({ page }, info) => {
  await page.route("**/auth/v1/token?*", route => route.fulfill({ status: 400, json: { code: "invalid_credentials", message: "Invalid login credentials" } }));
  for (const theme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: theme as "light" | "dark" });
    await page.goto("/login");
    await page.getByLabel("Email professionnel").fill("aicha@example.test");
    await page.getByLabel("Mot de passe", { exact: true }).fill("wrong-password");
    const submit = page.getByRole("button", { name: "Se connecter", exact: true });
    await submit.hover();
    for (const target of [submit]) expect(await contrast(target)).toBeGreaterThanOrEqual(4.5);
    await submit.click();
    const alert = page.getByRole("alert");
    await expect(alert).toContainText("Email ou mot de passe incorrect");
    expect(await contrast(alert)).toBeGreaterThanOrEqual(4.5);
    await page.screenshot({ path: info.outputPath(`login-error-${theme}.png`), fullPage: true });
  }
});

async function contrast(locator: ReturnType<Page["locator"]>) {
  return locator.evaluate(element => {
    const ctx = new OffscreenCanvas(1, 1).getContext("2d")!;
    const rgba = (color: string) => {
      ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data];
    };
    const over = (front: number[], back: number[]) => front.slice(0, 3).map((v, i) => v * front[3] / 255 + back[i] * (1 - front[3] / 255));
    const ancestors: Element[] = [];
    for (let current: Element | null = element; current; current = current.parentElement) ancestors.unshift(current);
    let background = [255, 255, 255];
    for (const ancestor of ancestors) background = over(rgba(getComputedStyle(ancestor).backgroundColor), background);
    const foreground = over(rgba(getComputedStyle(element).color), background);
    const luminance = (rgb: number[]) => rgb.map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
      .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
    const values = [luminance(background), luminance(foreground)].sort((a, b) => b - a);
    return (values[0] + .05) / (values[1] + .05);
  });
}

/** Lien « mot de passe oublié » tel que Supabase le renvoie : la session dans le fragment. */
function recoveryLink(): string {
  const session = JSON.parse(fakeSessionStorageState("http://localhost").origins[0].localStorage[0].value);
  return `/reset-password#access_token=${session.access_token}&expires_in=3600&expires_at=${session.expires_at}&refresh_token=r&token_type=bearer&type=recovery`;
}

// Régression : quand Supabase répondait avant l'affichage de l'écran, un lien valide était annoncé « indisponible ».
for (const [server, screen] of [[0, 0], [0, 1500], [1500, 0]]) {
  test(`un lien valide ouvre le formulaire (serveur ${server} ms, écran ${screen} ms) et impose un nouveau mot de passe`, async ({ page }) => {
    const user = JSON.parse(fakeSessionStorageState("http://localhost").origins[0].localStorage[0].value).user;
    const updates: unknown[] = [];
    await page.route("**/auth/v1/user*", async route => {
      if (route.request().method() === "PUT") updates.push(route.request().postDataJSON());
      else await new Promise(done => setTimeout(done, server));
      await route.fulfill({ json: user });
    });
    await page.route(/ResetPassword-.*\.js/, async route => { await new Promise(done => setTimeout(done, screen)); await route.continue(); });
    await page.goto(recoveryLink());
    await expect(page.getByRole("heading", { name: "Nouveau mot de passe", exact: true })).toBeVisible();
    // Ni un rechargement ni une autre page ne permettent de passer outre.
    await page.goto("/procurement/transactions");
    await expect(page.getByRole("heading", { name: "Nouveau mot de passe", exact: true })).toBeVisible();
    await page.getByRole("textbox", { name: "Nouveau mot de passe", exact: true }).fill("Bienvenue2026!");
    await expect(page.getByText("trop facile à deviner")).toBeVisible();
    await page.getByRole("textbox", { name: "Nouveau mot de passe", exact: true }).fill("mangue-baobab-7");
    await page.getByLabel("Confirmer le mot de passe", { exact: true }).fill("mangue-baobab-7");
    await page.getByRole("button", { name: "Mettre à jour le mot de passe" }).click();
    await expect(page).toHaveURL(/\/$/);
    expect(updates).toEqual([expect.objectContaining({ password: "mangue-baobab-7" })]);
  });
}

test("un lien expiré est expliqué, et la page demandée est rouverte après la connexion", async ({ page }) => {
  await page.goto("/login#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired");
  await expect(page.getByText("Ce lien a expiré ou a déjà servi")).toBeVisible();
  const session = JSON.parse(fakeSessionStorageState("http://localhost").origins[0].localStorage[0].value);
  await page.route("**/auth/v1/token?*", route => route.fulfill({ json: session }));
  await page.goto("/procurement/transactions?tab=po");
  await expect(page.getByRole("heading", { name: "Connexion", exact: true })).toBeVisible();
  await page.getByLabel("Email professionnel").fill("aicha@example.test");
  await page.getByLabel("Mot de passe", { exact: true }).fill("mangue-baobab-7");
  await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  await expect(page).toHaveURL(/\/procurement\/transactions\?tab=po/);
});

test("lien reçu par courriel : rien n’est utilisé avant le clic, et l’écran tient sur un téléphone", async ({ page }) => {
  const used: unknown[] = [];
  await page.route("**/auth/v1/verify*", route => { used.push(route.request().postDataJSON()); return route.fulfill({ status: 403, json: { code: 403, error_code: "otp_expired", msg: "expired" } }); });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/email-link#type=signup&token_hash=jeton");
  await expect(page.getByRole("heading", { name: "Confirmer votre adresse" })).toBeVisible();
  await contained(page);
  expect(used).toEqual([]);
  await page.getByRole("button", { name: "Confirmer mon adresse" }).click();
  await expect(page.getByRole("heading", { name: "Ce lien ne peut plus servir" })).toBeVisible();
  await contained(page);
  expect(used).toEqual([expect.objectContaining({ type: "signup", token_hash: "jeton" })]);
  expect(new URL(page.url()).hash).toBe("");
});

test("adresse non confirmée : le lien se redemande depuis la connexion", async ({ page }) => {
  await page.route("**/auth/v1/token*", route => route.fulfill({ status: 400, json: { code: 400, error_code: "email_not_confirmed", msg: "x" } }));
  const asked: unknown[] = [];
  await page.route("**/auth/v1/resend*", route => { asked.push(route.request().postDataJSON()); return route.fulfill({ json: {} }); });
  await page.goto("/login");
  await page.getByLabel("Email professionnel").fill("aicha@example.test");
  await page.getByLabel("Mot de passe", { exact: true }).fill("password-123");
  await page.getByRole("button", { name: "Se connecter", exact: true }).click();
  await page.getByRole("button", { name: "Renvoyer le lien de confirmation" }).click();
  await expect(page.getByRole("status")).toContainText("un nouveau lien vient d’y être envoyé");
  expect(asked).toEqual([expect.objectContaining({ type: "signup", email: "aicha@example.test" })]);
});
