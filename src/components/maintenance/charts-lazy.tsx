import { lazy, Suspense, type ComponentProps } from "react";

// Les graphes de suivi sont chargés à la demande : les écrans qui les montrent n'embarquent pas la bibliothèque de
// graphiques dans leur propre module. Pendant le chargement, rien n'est affiché : le tableau en dessous suffit à lire.
const load = () => import("@/components/maintenance/MaintenanceCharts");
const Pareto = lazy(() => load().then((m) => ({ default: m.ParetoChart })));
const Cost = lazy(() => load().then((m) => ({ default: m.CostChart })));
const Load = lazy(() => load().then((m) => ({ default: m.LoadChart })));
const Technician = lazy(() => load().then((m) => ({ default: m.TechnicianChart })));

export const ParetoChart = (props: ComponentProps<typeof Pareto>) => <Suspense fallback={null}><Pareto {...props} /></Suspense>;
export const CostChart = (props: ComponentProps<typeof Cost>) => <Suspense fallback={null}><Cost {...props} /></Suspense>;
export const LoadChart = (props: ComponentProps<typeof Load>) => <Suspense fallback={null}><Load {...props} /></Suspense>;
export const TechnicianChart = (props: ComponentProps<typeof Technician>) => <Suspense fallback={null}><Technician {...props} /></Suspense>;
