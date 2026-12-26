import { rowsHeight } from "@/lib/charts";
import { lazy, Suspense, type ComponentProps } from "react";

// Les graphes sont chargés à la demande : un écran qui en montre n'embarque pas la bibliothèque de graphiques.
// Pendant le chargement, une zone vide garde la hauteur : le tableau qui suit ne bouge pas sous le doigt.
const load = () => import("@/components/charts/Charts");
const wait = (n: number, per: number, legend = false) => <div style={rowsHeight(n, per)} className={legend ? "mb-6" : undefined} aria-hidden />;
const LazyPlanActual = lazy(() => load().then((m) => ({ default: m.PlanActual })));
const LazyRankedBars = lazy(() => load().then((m) => ({ default: m.RankedBars })));
const LazyVarianceBars = lazy(() => load().then((m) => ({ default: m.VarianceBars })));
const LazyPareto = lazy(() => load().then((m) => ({ default: m.Pareto })));
const LazyWaterfall = lazy(() => load().then((m) => ({ default: m.Waterfall })));
const LazyLoadColumns = lazy(() => load().then((m) => ({ default: m.LoadColumns })));

export const LoadColumns = (props: ComponentProps<typeof LazyLoadColumns>) => <Suspense fallback={<div className="mb-6 h-52" aria-hidden />}><LazyLoadColumns {...props} /></Suspense>;
export const PlanActual = (props: ComponentProps<typeof LazyPlanActual>) => <Suspense fallback={props.time ? <div className="mb-6 h-52" aria-hidden /> : wait(props.rows.length, 44, true)}><LazyPlanActual {...props} /></Suspense>;
export const RankedBars = (props: ComponentProps<typeof LazyRankedBars>) => <Suspense fallback={wait(props.rows.length, 34)}><LazyRankedBars {...props} /></Suspense>;
export const VarianceBars = (props: ComponentProps<typeof LazyVarianceBars>) => <Suspense fallback={wait(props.rows.length, 44)}><LazyVarianceBars {...props} /></Suspense>;
export const Pareto = (props: ComponentProps<typeof LazyPareto>) => <Suspense fallback={<div className="mb-6 h-64" aria-hidden />}><LazyPareto {...props} /></Suspense>;
export const Waterfall = (props: ComponentProps<typeof LazyWaterfall>) => <Suspense fallback={wait(props.rows.length, 34)}><LazyWaterfall {...props} /></Suspense>;
