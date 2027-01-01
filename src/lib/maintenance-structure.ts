import { maskLevel, type CodeStructure, type MachineType } from "@/lib/code-structures";
import type { MaintenanceBomLine, MaintenanceEvent, NotificationStatus, OrderStatus } from "@/lib/maintenance";

/** V485 : arborescence dépliée d'un emplacement ou d'un équipement, dans l'ordre d'affichage rendu par la base. */
export interface StructureNode {
  key: string; parent_key: string | null; depth: number; kind: "location" | "equipment" | "item"; id: string; code: string; name: string;
  status: string | null; criticality: string | null; quantity: number | null; total: number | null; unit: string | null;
  on_hand: number | null; note: string | null; assembly: boolean;
}
export interface Structure { total: number; nodes: StructureNode[] }
export interface ObjectBom { version: number; lines: MaintenanceBomLine[] }
export interface LocationDetail {
  location: { id: string; code: string; name: string; parent_id: string | null; active: boolean; version: number };
  path: { id: string; code: string; name: string }[]; structure: Structure; bom: ObjectBom;
  counts: { locations: number; equipment: number; open_orders: number; open_notifications: number };
  orders: { id: string; number: string; title: string; status: OrderStatus; planned_start: string | null; equipment_code: string | null }[];
  notifications: { id: string; number: string; title: string; status: NotificationStatus; reported_at: string; equipment_code: string | null }[];
  plans: { id: string; code: string; name: string; status: string; equipment_code: string }[]; events: MaintenanceEvent[];
}

/** Lignes à montrer : sans les pièces si demandé, et sans ce qui est sous une ligne repliée. */
export function visibleNodes(nodes: StructureNode[], collapsed: ReadonlySet<string>, withParts: boolean) {
  const shown = withParts ? nodes : nodes.filter((n) => n.kind !== "item");
  const parents = new Set(shown.map((n) => n.parent_key));
  const hidden = new Set<string>();
  return shown.flatMap((node) => {
    if (node.parent_key !== null && (hidden.has(node.parent_key) || collapsed.has(node.parent_key))) { hidden.add(node.key); return []; }
    return [{ node, hasChildren: parents.has(node.key) }];
  });
}

const next = (codes: string[], prefix: string, width: number): string | null => {
  const used = codes.map((c) => c.toUpperCase()).filter((c) => c.startsWith(prefix) && c.length === prefix.length + width)
    .map((c) => c.slice(prefix.length)).filter((c) => /^\d+$/.test(c)).map(Number);
  const n = String(Math.max(0, ...used) + 1);
  return n.length > width ? null : prefix + n.padStart(width, "0");
};

/**
 * Code proposé pour un nouvel emplacement : code du poste supérieur, puis le numéro libre suivant, dans la forme fixée par
 * la structure de la société. Un niveau fait de lettres ne se devine pas : seul son début est proposé.
 * `type` : lettres du type de machine, mises en tête de la position (CR puis 001).
 */
export function suggestLocationCode(structure: CodeStructure | undefined, parent: string | null, codes: string[], type = ""): string {
  if (!structure) return (parent ? next(codes, `${parent.toUpperCase()}-`, 2) : next(codes, "EMP-", 3)) ?? "";
  const { edit_mask: mask, level_ends: ends } = structure;
  const level = parent ? maskLevel(mask, ends, parent) : 0;
  if (level === null || level >= ends.length) return "";
  const segment = mask.slice(level ? ends[level - 1] : 0, ends[level]);
  const separator = segment.match(/^[^NAX]*/)![0], body = segment.slice(separator.length);
  const prefix = (parent ?? "").toUpperCase() + separator;
  if (type && typeFits(body, type)) return next(codes, prefix + type, body.length - type.length) ?? prefix + type;
  return (/^[NX]+$/.test(body) ? next(codes, prefix, body.length) : null) ?? prefix;
}

const typeFits = (body: string, type: string) => body.length > type.length && /^[NX]+$/.test(body.slice(type.length))
  && [...type].every((c, i) => body[i] === "X" || (body[i] === "A" ? /[A-Z]/ : /[0-9]/).test(c));

/** Types de machine à proposer sous ce poste : seulement si le niveau suivant est une position qui peut les porter. */
export function machineTypesUnder(structure: CodeStructure | undefined, parent: string | null): MachineType[] {
  if (!structure) return [];
  const level = parent ? maskLevel(structure.edit_mask, structure.level_ends, parent) : 0;
  if (level === null || structure.level_roles?.[level] !== "position") return [];
  const body = structure.edit_mask.slice(level ? structure.level_ends[level - 1] : 0, structure.level_ends[level]).replace(/^[^NAX]*/, "");
  return (structure.machine_types ?? []).filter((m) => typeFits(body, m.code));
}
