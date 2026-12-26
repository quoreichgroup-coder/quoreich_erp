/** Tous les écrans et onglets du module Maintenance : un onglet ajouté s'ajoute ici, il est alors vérifié dans les deux langues. */
const T = "/maintenance/transactions?tab=", D = "/maintenance/master-data?tab=";
export const ECRANS_MAINTENANCE = ["/maintenance", `${T}notifications`, `${T}orders`, `${T}orders&order=o2`, `${T}preventive`, `${T}planning`, `${T}my-work`,
  `${T}picking`, `${T}picking&view=recent`, `${T}claims`, `${T}planning&view=week`, `${T}planning&view=orders`, `${T}planning&view=shutdowns`, `${T}planning&view=baselines`,
  `${D}equipment`, `${D}equipment&equipment=e0`, `${D}locations`, `${D}work-centers`, `${D}calendars`, `${D}task-lists`, `${D}classes`, `${D}crews`, `${D}critical-parts`, `${D}warranties`,
  `${T}preventive&section=points`, `${T}preventive&section=alerts`, `${T}preventive&section=forecast`,
  "/maintenance/reporting", "/maintenance/reporting?tab=reliability", "/maintenance/reporting?tab=work", "/maintenance/reporting?tab=technicians",
  "/maintenance/reporting?tab=orders", "/maintenance/reporting?tab=warranties", ...["late", "notices", "variances", "rules"].map((x) => `/maintenance/control?tab=${x}`), "/maintenance/settings",
  ...["orders", "execution", "posting", "planning", "reliability", "warranties"].map((x) => `/maintenance/settings?tab=${x}`)];
