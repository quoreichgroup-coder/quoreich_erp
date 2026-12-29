import { createContext, useContext } from "react";

/** Fourni par une fenêtre gardée ; ailleurs, sans effet. */
export const MarkUnsavedContext = createContext<() => void>(() => {});
/** Pour une valeur écrite dans la fenêtre sans frappe (résultat inséré) : elle compte comme une saisie à enregistrer. */
export const useMarkUnsaved = () => useContext(MarkUnsavedContext);
