
import { getTranslations } from "next-intl/server";

import { Link } from "@/i18n/navigation";
import {
  Kartica,
  Odabir,
  Oznaka,
  Tablica,
} from "@/components/ui";
import { upit } from "@/lib/auth/guard";
import { formatDatum } from "@/lib/domena/vrijeme";
import {
  type RedUpozorenja,
  type VrstaUpozorenja,
  upozorenjaKolegija,
} from "@/lib/servisi/upozorenja";
import { grupeKolegija } from "@/lib/servisi/uvoz";

const VRSTE = [
  "dolaznost_ispod_praga",
  "dolaznost_rizik",
  "uzastopni_izostanci",
  "nepredano",
  "dorada_bez_predaje",
  "bodovi_rizik",
] as const satisfies readonly VrstaUpozorenja[];

function tonUpozorenja(
  vrsta: VrstaUpozorenja,
): "upozorenje" | "greska" {
  switch (vrsta) {
    case "dolaznost_ispod_praga":
    case "uzastopni_izostanci":
    case "dorada_bez_predaje":
      return "upozorenje";

    case "dolaznost_rizik":
    case "nepredano":
    case "bodovi_rizik":
      return "greska";
  }
}

export default async function Upozorenja({
  params,
  searchParams,
}: PageProps<"/[locale]/nastava/[kolegijId]/upozorenja">) {
  const { kolegijId, locale } = await params;
  const sp = await searchParams;

  const jezik = locale === "en" ? "en" : "hr";
  const localeBrojeva = jezik === "en" ? "en-GB" : "hr-HR";

  const t = await getTranslations("warnings");

  const putanja = `/nastava/${kolegijId}/upozorenja`;
  const putanjaStudenti = `/nastava/${kolegijId}/studenti`;

  const vrsta =
    typeof sp.vrsta === "string" &&
    VRSTE.includes(sp.vrsta as VrstaUpozorenja)
      ? (sp.vrsta as VrstaUpozorenja)
      : "";

  const grupa =
    typeof sp.grupa === "string" ? sp.grupa : "";

  const { upozorenja, grupe } = await upit(async (tx) => {
    const [upozorenja, grupe] = await Promise.all([
      upozorenjaKolegija(tx, kolegijId),
      grupeKolegija(tx, kolegijId),
    ]);

    return { upozorenja, grupe };
  });

  // Brojimo sve upozorenja dostupna pozivatelju,
  // neovisno o trenutačno odabranim filtrima.
  const brojPoVrsti = Object.fromEntries(
    VRSTE.map((v) => [
      v,
      upozorenja.filter((u) => u.vrsta === v).length,
    ]),
  ) as Record<VrstaUpozorenja, number>;

  const filtrirani = upozorenja.filter((u) => {
    if (vrsta && u.vrsta !== vrsta) {
      return false;
    }

    if (
      grupa &&
      u.grupa_p_id !== grupa &&
      u.grupa_v_id !== grupa
    ) {
      return false;
    }

    return true;
  });

  const formatirajBroj = (vrijednost: number | null) =>
    vrijednost === null
      ? "—"
      : vrijednost.toLocaleString(localeBrojeva, {
          maximumFractionDigits: 1,
        });

  function detaljUpozorenja(
    upozorenje: RedUpozorenja,
  ): string {
    const vrijednost = formatirajBroj(
      upozorenje.vrijednost,
    );

    const zadatak =
      upozorenje.zadatak_naslov ??
      t("unknownAssignment");

    switch (upozorenje.vrsta) {
      case "dolaznost_ispod_praga":
      case "dolaznost_rizik":
        return upozorenje.prag === null
          ? t("details.attendanceValueOnly", {
              value: vrijednost,
            })
          : t("details.attendance", {
              value: vrijednost,
              threshold: formatirajBroj(
                upozorenje.prag,
              ),
            });

      case "uzastopni_izostanci":
        return t("details.consecutiveAbsences", {
          count: Math.round(
            upozorenje.vrijednost ?? 0,
          ),
        });

      case "nepredano":
        return t("details.notSubmitted", {
          assignment: zadatak,
          days: vrijednost,
        });

      case "dorada_bez_predaje":
        return t("details.revisionOverdue", {
          assignment: zadatak,
          days: vrijednost,
        });

      case "bodovi_rizik":
        return t("details.pointsLost", {
          points: vrijednost,
        });
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold">
          {t("title")}
        </h2>

        <p className="mt-1 text-sm text-tekst-slab">
          {t("description")}
        </p>
      </div>

      <section>
        <h3 className="mb-3 text-sm font-medium">
          {t("countsTitle")}
        </h3>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {VRSTE.map((v) => (
            <Kartica key={v}>
              <Link
                href={`${putanja}?vrsta=${v}`}
                className="flex items-center justify-between gap-3 hover:underline"
              >
                <span className="text-sm font-medium">
                  {t(`types.${v}`)}
                </span>

                <span className="text-2xl font-semibold tabular-nums">
                  {brojPoVrsti[v]}
                </span>
              </Link>
            </Kartica>
          ))}
        </div>
      </section>

      <form
        action={putanja}
        method="get"
        className="flex flex-wrap items-end gap-3"
      >
        <Odabir
          oznaka={t("filters.type")}
          name="vrsta"
          defaultValue={vrsta}
        >
          <option value="">
            {t("filters.allTypes")}
          </option>

          {VRSTE.map((v) => (
            <option key={v} value={v}>
              {t(`types.${v}`)}
            </option>
          ))}
        </Odabir>

        <Odabir
          oznaka={t("filters.group")}
          name="grupa"
          defaultValue={grupa}
        >
          <option value="">
            {t("filters.allGroups")}
          </option>

          {grupe.map((g) => (
            <option key={g.id} value={g.id}>
              {g.naziv}
            </option>
          ))}
        </Odabir>

        <button
          type="submit"
          className="rounded-md border border-rub bg-povrsina px-3 py-2 text-sm"
        >
          {t("filters.apply")}
        </button>

        <Link
          href={putanja}
          className="inline-flex items-center justify-center rounded-md border border-rub bg-povrsina px-3 py-2 text-sm"
        >
          {t("filters.reset")}
        </Link>
      </form>

      <p className="text-sm text-tekst-slab">
        {t("resultsCount", {
          filtered: filtrirani.length,
          total: upozorenja.length,
        })}
      </p>

      <Tablica>
        <thead>
          <tr>
            <th>{t("columns.student")}</th>
            <th>{t("columns.jmbag")}</th>
            <th>{t("columns.groups")}</th>
            <th>{t("columns.type")}</th>
            <th>{t("columns.details")}</th>
            <th>{t("columns.since")}</th>
          </tr>
        </thead>

        <tbody>
          {filtrirani.map((u) => (
            <tr
              key={[
                u.student_id,
                u.vrsta,
                u.tip ?? "",
                u.zadatak_id ?? "",
              ].join("-")}
            >
              <td>
                <Link href={`${putanjaStudenti}/${u.student_id}`}className="font-medium hover:underline">{u.prezime} {u.ime}</Link>
              </td>

              <td className="tabular-nums">
                {u.jmbag}
              </td>

              <td className="text-sm">
                {[u.grupa_p, u.grupa_v]
                  .filter(Boolean)
                  .join(" / ") || "—"}
              </td>

              <td>
                <Oznaka ton={tonUpozorenja(u.vrsta)}>
                  {t(`types.${u.vrsta}`)}
                </Oznaka>
              </td>

              <td>{detaljUpozorenja(u)}</td>

              <td className="whitespace-nowrap text-tekst-slab">
                {u.od
                  ? formatDatum(u.od, jezik)
                  : t("noDate")}
              </td>
            </tr>
          ))}

          {filtrirani.length === 0 && (
            <tr>
              <td
                colSpan={6}
                className="py-6 text-center text-tekst-slab"
              >
                {t("empty")}
              </td>
            </tr>
          )}
        </tbody>
      </Tablica>
    </div>
  );
}