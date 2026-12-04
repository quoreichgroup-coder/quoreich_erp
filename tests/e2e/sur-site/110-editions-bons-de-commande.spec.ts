import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type APIRequestContext } from "@playwright/test";
import { identifiants, RUN } from "../parcours/outils";

// Bon de commande officiel (V143) : modèles installés, rendu serveur par Gotenberg, archive immuable,
// réimpression à l'identique, idempotence de la demande et remplacement motivé.
const ids = identifiants();
const BASE = process.env.E2E_API_URL ?? "http://127.0.0.1:8090";
const OUT = "output/achats-impressions";
const ISSUABLE = ["approved", "ordered", "partially_received", "received", "closed"];

test.use({ storageState: { cookies: [], origins: [] } });

test("bon de commande archivé : modèle publié, PDF figé, réimpression identique et remplacement motivé", async ({ request }) => {
  test.skip(!ids, "identifiants du compte de test absents");

  const login = await request.post(`${BASE}/auth/v1/token?grant_type=password`, {
    data: { email: ids!.email, password: ids!.password },
  });
  expect(login.ok(), "connexion API sur site").toBeTruthy();
  const { access_token: token } = await login.json() as { access_token: string };
  const headers = { Authorization: `Bearer ${token}` };

  const installed = await request.post(`${BASE}/api/v1/document-templates/purchase-orders/defaults`, { headers });
  expect(installed.ok(), "installation des modèles de bon de commande").toBeTruthy();
  const templates = await installed.json() as Array<{ id: string; preset_key: string; current_version_id: string | null }>;
  expect(templates.map((t) => t.preset_key).sort()).toEqual(["reference-PO0004821", "standard"]);
  expect(templates.every((t) => t.current_version_id), "les deux modèles sont publiés").toBeTruthy();
  // V187 : la version courante des modèles fournis porte le gabarit qui masque les champs vides.
  const current = (templates as Array<{ current_version_id: string; versions: Array<{ id: string; content_html: string }> }>)
    .map((t) => t.versions.find((v) => v.id === t.current_version_id)?.content_html ?? "");
  expect(current.every((html) => html.includes('data-po-gabarit="2"')), "gabarit V187 publié").toBeTruthy();

  const pos = await request.get(`${BASE}/api/v1/procurement/purchase-orders`, { headers });
  expect(pos.ok(), "liste des commandes").toBeTruthy();
  const orders = (await pos.json() as Array<{ id: string; po_number: string; status: string }>)
    .filter((po) => ISSUABLE.includes(po.status));
  expect(orders.length, "une commande approuvée dans la société de test").toBeGreaterThan(0);

  // Une commande déjà éditée est réutilisée : la demande doit alors rendre la même édition.
  let po = orders[0];
  let first: Edition | undefined;
  for (const candidate of orders) {
    const history = await editionsOf(request, headers, candidate.id);
    const ready = history.find((e) => e.status === "ready" && !history.some((o) => o.replaces_id === e.id));
    if (ready) { po = candidate; first = ready; break; }
    if (history.length === 0) { po = candidate; break; }
  }

  if (!first) {
    const issue = await request.post(`${BASE}/api/v1/document-editions`, { headers, data: { po_id: po.id } });
    expect(issue.ok(), `demande de rendu : ${await issue.text()}`).toBeTruthy();
    first = await waitForReady(request, headers, po.id, (await issue.json()).id);
  }
  const firstPdf = await download(request, headers, first.id);
  expect(firstPdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  const firstHash = sha(firstPdf);
  expect(firstHash, "empreinte archivée").toBe(first.pdf_sha256);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(`${OUT}/bon-de-commande-archive.pdf`, firstPdf);

  const again = await request.post(`${BASE}/api/v1/document-editions`, { headers, data: { po_id: po.id } });
  expect(again.ok()).toBeTruthy();
  expect((await again.json()).id, "une deuxième demande rend l'édition existante").toBe(first.id);

  const noReason = await request.post(`${BASE}/api/v1/document-editions`, {
    headers, data: { po_id: po.id, replace_id: first.id, reason: "   " },
  });
  expect(noReason.status(), "remplacement sans motif refusé").toBeGreaterThanOrEqual(400);

  const landscape = templates.find((t) => t.preset_key === "reference-PO0004821")!;
  const replace = await request.post(`${BASE}/api/v1/document-editions`, {
    headers, data: { po_id: po.id, replace_id: first.id, template_id: landscape.id, reason: `Recette ${RUN}` },
  });
  expect(replace.ok(), `remplacement motivé : ${await replace.text()}`).toBeTruthy();
  const replacement = await waitForReady(request, headers, po.id, (await replace.json()).id);
  expect(replacement.replaces_id).toBe(first.id);
  // V186 : l'instantané d'une nouvelle édition porte des valeurs de lecture, pas les valeurs brutes de la base.
  expect(replacement.context?.document?.order_date, "date JJ/MM/AAAA").toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
  expect(replacement.context?.document?.total, "montant formaté (séparateur de milliers)").not.toMatch(/\d{4}|\.\d\d$/);
  for (const line of replacement.context?.lines ?? []) expect(line.unit_cost ?? "", "prix de ligne formaté").not.toMatch(/\.\d\d$/);
  const replacementPdf = await download(request, headers, replacement.id);
  writeFileSync(`${OUT}/bon-de-commande-archive-paysage.pdf`, replacementPdf);
  expect(sha(replacementPdf)).toBe(replacement.pdf_sha256);
  expect(sha(replacementPdf)).not.toBe(firstHash);
  expect(await download(request, headers, first.id), "l'original reste intact").toEqual(firstPdf);
});

type Edition = {
  id: string; status: string; pdf_sha256: string; replaces_id: string | null; error: string | null;
  context?: { document?: Record<string, string | null>; lines?: Array<Record<string, string | null>> };
};

const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

async function editionsOf(request: APIRequestContext, headers: Record<string, string>, poId: string) {
  const response = await request.get(`${BASE}/api/v1/document-editions?poId=${poId}`, { headers });
  expect(response.ok(), "liste des éditions archivées").toBeTruthy();
  return await response.json() as Edition[];
}

async function waitForReady(request: APIRequestContext, headers: Record<string, string>, poId: string, editionId: string) {
  const expires = Date.now() + 45_000;
  while (Date.now() < expires) {
    const edition = (await editionsOf(request, headers, poId)).find((item) => item.id === editionId);
    expect(edition, "édition créée").toBeTruthy();
    if (edition!.status === "ready") return edition!;
    if (edition!.status === "failed") throw new Error(edition!.error ?? "Échec du rendu PDF sans détail");
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error("Le rendu du PDF n'est pas terminé après 45 secondes");
}

async function download(request: APIRequestContext, headers: Record<string, string>, id: string) {
  const response = await request.get(`${BASE}/api/v1/document-editions/${id}/download`, { headers });
  expect(response.ok(), "téléchargement de l'archive immuable").toBeTruthy();
  return response.body();
}
