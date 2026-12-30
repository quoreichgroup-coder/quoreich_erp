import { tr } from "@/i18n";
import { readXlsx, XlsxError, type WorksheetLimits } from "@/lib/xlsx";

/** `readXlsx` pour les écrans : même lecture, refus dans la langue de l'utilisateur. */
export async function readWorkbook(buf: ArrayBuffer, limits?: WorksheetLimits) {
  try {
    return await readXlsx(buf, limits);
  } catch (e) {
    if (e instanceof XlsxError) throw new Error(tr(`documents:xlsx.${e.code}`, { ...e.params, defaultValue: e.message }));
    throw e;
  }
}
