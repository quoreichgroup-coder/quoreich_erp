/**
 * Client HTTP de l'API Java QUOREICH.
 *
 * L'API est optionnelle côté front : tant que `VITE_QERP_API_URL` n'est pas définie,
 * `isApiEnabled()` vaut `false` et les hooks migrés (AR) continuent d'interroger Supabase.
 * La bascule d'un environnement est donc une variable, pas un déploiement du front.
 *
 * Le jeton est celui de la session courante : l'API ne lit jamais la société dans le jeton
 * (elle vient de `profiles`), si bien que ce client n'envoie aucun paramètre de société.
 */
import { tr } from "@/i18n";
import { supabase } from "@/integrations/supabase/client";
import { queryClient } from "@/lib/query-client";

const RAW_BASE = (import.meta.env.VITE_QERP_API_URL as string | undefined) ?? "";

export function apiBaseUrl(): string {
  return RAW_BASE.replace(/\/+$/, "");
}

export function isApiEnabled(): boolean {
  return apiBaseUrl() !== "";
}

/** Lecture du profil (`ownProfileQuery`) : c'est elle qui dit si le serveur reconnaît encore la session. */
const OWN_PROFILE_PATH = "/api/v1/me";

/** Erreur HTTP de l'API : `message` est le texte générique renvoyé par le serveur. */
export class ApiHttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    /** SQLSTATE du refus de la base, quand l'API le transmet (ex. « QG007 », « 23505 »). */
    public readonly code?: string,
    /** Clé de traduction et paramètres publics du refus (V155), à valider par `publicError`. */
    public readonly key?: string,
    public readonly params?: unknown,
  ) {
    super(message);
    this.name = "ApiHttpError";
  }
}

/** Message quand le serveur n'en donne pas un à lui : dire à l'utilisateur quoi faire, pas le code. */
export function defaultMessage(status: number): string {
  if (status === 401) return tr("common:http_errors.unauthorized", { defaultValue: "Session non reconnue par le serveur : reconnectez-vous" });
  if (status === 403) return tr("common:http_errors.forbidden", { defaultValue: "Accès refusé : droits insuffisants dans la société courante" });
  if (status === 404) return tr("common:http_errors.not_found", { defaultValue: "Élément introuvable, ou non visible dans la société courante" });
  if (status >= 500) return tr("common:http_errors.server", { defaultValue: "Le serveur a rencontré une erreur : réessayez, ou contactez l'administrateur" });
  return tr("common:http_errors.other", { status, defaultValue: "Erreur {{status}}" });
}

async function authorizedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new ApiHttpError(401, tr("common:http_errors.expired", { defaultValue: "Session expirée, reconnectez-vous" }));

  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (init.body !== undefined && !(init.body instanceof FormData)) headers.set("Content-Type", "application/json");

  const response = await fetch(`${apiBaseUrl()}${path}`, { ...init, headers });
  if (!response.ok) {
    // Session refusée en cours de travail (membre désactivé, appareil déconnecté) : relire le profil fait dire à la garde des
    // pages pourquoi, au lieu de listes vides. Le profil lui-même est exclu : son refus est déjà la réponse attendue.
    if (response.status === 401 && path !== OWN_PROFILE_PATH) void queryClient.invalidateQueries({ queryKey: ["profile"] });
    // Message par défaut quand le serveur n'en donne pas (401 et 403 de la couche sécurité
    // arrivent sans corps) : dire à l'utilisateur quoi faire, pas seulement le code.
    let message = defaultMessage(response.status);
    let code: string | undefined;
    let key: string | undefined;
    let params: unknown;
    try {
      const body = (await response.json()) as { error?: string; status?: number; path?: string; code?: string; error_code?: string; msg?: string; key?: string; params?: unknown };
      // Serveur d'identité : « code » y est le statut HTTP, le motif est dans « error_code ».
      code = body.error_code ?? body.code;
      key = typeof body.key === "string" ? body.key : undefined;
      params = body.params;
      // Seuls les refus rédigés par l'API ({"error": "…"}) sont affichés tels quels. Le corps
      // d'erreur par défaut de Spring ({"status", "error": "Not Found", "path"}) n'est qu'un
      // libellé HTTP en anglais : on garde le message par défaut, qui dit quoi faire.
      if (body.error && body.path === undefined && body.status === undefined) message = body.error;
      // 404 au format Spring : c'est la ROUTE qui n'existe pas (un élément introuvable renvoie
      // un 404 sans corps). Cas typique : API lancée sur une version plus ancienne que l'écran.
      else if (response.status === 404 && body.path !== undefined) {
        message = tr("common:http_errors.outdated", { defaultValue: "Service introuvable sur le serveur : l'API est plus ancienne que l'application, redémarrez-la" });
      }
    } catch {
      /* corps absent ou non JSON : on garde le message par défaut */
    }
    throw new ApiHttpError(response.status, message, code, key, params);
  }
  return response;
}

export async function apiGet<T>(path: string, options: Pick<RequestInit, "signal"> = {}): Promise<T> {
  return (await authorizedFetch(path, options)).json() as Promise<T>;
}

/** Une écriture peut répondre sans corps (204, ou 200 vide) : elle a réussi, il n'y a rien à lire. */
async function written<T>(response: Response): Promise<T> {
  if (response.status === 204 || response.headers?.get("content-length") === "0") return undefined as T;
  return (await response.json()) as T;
}

export async function apiPost<T>(path: string, body: unknown): Promise<T> {
  return written<T>(await authorizedFetch(path, { method: "POST", body: JSON.stringify(body) }));
}

export async function apiPut<T>(path: string, body: unknown): Promise<T> {
  return written<T>(await authorizedFetch(path, { method: "PUT", body: JSON.stringify(body) }));
}

export async function apiPatch<T>(path: string, body: unknown): Promise<T> {
  return written<T>(await authorizedFetch(path, { method: "PATCH", body: JSON.stringify(body) }));
}

export async function apiDelete<T>(path: string): Promise<T> {
  return written<T>(await authorizedFetch(path, { method: "DELETE" }));
}

/** Télécharge un fichier servi par l'API (un simple lien ne porte pas le jeton de session). */
export async function apiDownloadFile(path: string, filename: string): Promise<void> {
  saveFileBlob(await (await authorizedFetch(path)).blob(), filename);
}

/** Réponse authentifiée pour lire un fichier en flux et vérifier sa taille et son intégrité. */
export function apiGetFileResponse(path: string): Promise<Response> {
  return authorizedFetch(path);
}

export function saveFileBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export const apiDownloadCsv = apiDownloadFile;

/** Envoie un fichier (multipart) à l'API ; le navigateur pose lui-même l'en-tête de type. */
export async function apiUpload<T>(path: string, field: string, file: File): Promise<T> {
  const form = new FormData();
  form.append(field, file);
  return (await authorizedFetch(path, { method: "POST", body: form })).json() as Promise<T>;
}

/** Ouvre dans un nouvel onglet un fichier servi par l'API (avec jeton : un lien direct n'en porte pas). */
export async function apiOpenFile(path: string): Promise<void> {
  const blob = await (await authorizedFetch(path)).blob();
  const url = URL.createObjectURL(blob);
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
