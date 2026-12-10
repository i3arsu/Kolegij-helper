
type Locale = "hr" | "en";

type VrijednostCsv = string | number | null;

/**
 * Formatira broj bez grupiranja tisućica.
 * Hrvatski CSV koristi decimalni zarez, engleski decimalnu točku.
 */
function formatirajBroj(
  vrijednost: number,
  locale: Locale,
): string {
  const broj = String(vrijednost);

  return locale === "hr"
    ? broj.replace(".", ",")
    : broj;
}

/**
 * Štiti tekstualne vrijednosti od CSV formula injection napada.
 * Numeričke vrijednosti ostaju numeričke.
 */
function zastitiFormulu(vrijednost: string): string {
  return /^[=+\-@\t\r]/.test(vrijednost)
    ? `'${vrijednost}`
    : vrijednost;
}

/**
 * Pretvara jednu vrijednost u CSV ćeliju.
 */
function formatirajCeliju(
  vrijednost: VrijednostCsv,
  locale: Locale,
  separator: string,
): string {
  if (vrijednost === null) {
    return "";
  }

  const tekst =
    typeof vrijednost === "number"
      ? formatirajBroj(vrijednost, locale)
      : vrijednost;

  // Zaštita se primjenjuje na sve vrijednosti, uključujući negativne brojeve.
  const siguranTekst = zastitiFormulu(tekst);
  const escapiraniTekst = siguranTekst.replace(/"/g, '""');

  const trebaNavodnike =
    siguranTekst.includes(separator) ||
    siguranTekst.includes('"') ||
    siguranTekst.includes("\r") ||
    siguranTekst.includes("\n");

  return trebaNavodnike
    ? `"${escapiraniTekst}"`
    : escapiraniTekst;
}

/**
 * Generira CSV datoteku kompatibilnu s Excelom.
 *
 * - UTF-8 BOM
 * - Separator i decimalni znak prema jeziku
 * - CRLF završetak redaka
 * - Escaping navodnika i ćelija
 * - Zaštita od CSV formula injection napada
 */
export function uCsv(
  redovi: VrijednostCsv[][],
  locale: Locale,
): string {
  const separator = locale === "hr" ? ";" : ",";

  const sadrzaj = redovi
    .map((red) =>
      red
        .map((vrijednost) =>
          formatirajCeliju(vrijednost, locale, separator),
        )
        .join(separator),
    )
    .join("\r\n");

  return `\uFEFF${sadrzaj}`;
}