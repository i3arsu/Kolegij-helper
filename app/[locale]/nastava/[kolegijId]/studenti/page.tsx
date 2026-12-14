
import { getTranslations } from "next-intl/server";
import { Link } from "@/i18n/navigation";
import { Odabir, Postotak, Tablica } from "@/components/ui";
import { upit } from "@/lib/auth/guard";
import { formatDatum } from "@/lib/domena/vrijeme";
import { studentiKolegija } from "@/lib/servisi/studenti";
import { grupeKolegija } from "@/lib/servisi/uvoz";

function formatBroj(vrijednost: number, jezik: string) {
  return new Intl.NumberFormat(jezik, {
    maximumFractionDigits: 2,
  }).format(vrijednost);
}

export default async function Studenti({
  params,
  searchParams,
}: PageProps<"/[locale]/nastava/[kolegijId]/studenti">) {
  const { kolegijId, locale } = await params;
  const jezik = locale === "en" ? "en" : "hr";

  const [t, tw] = await Promise.all([
    getTranslations("teacherStudentList"),
    getTranslations("warnings"),
  ]);

  const sp = await searchParams;

  const grupa = typeof sp.grupa === "string" ? sp.grupa : "";
  const q = typeof sp.q === "string" ? sp.q.trim().toLowerCase() : "";
  const ispod = sp.ispod === "1";
  const ispisani = sp.ispisani === "1";

  const upozorenjeParam =
    typeof sp.upozorenje === "string" ? sp.upozorenje : "";

  const vrsteUpozorenja = [
    {
      value: "dolaznost_ispod_praga",
      naziv: tw("types.dolaznost_ispod_praga"),
    },
    {
      value: "dolaznost_rizik",
      naziv: tw("types.dolaznost_rizik"),
    },
    {
      value: "uzastopni_izostanci",
      naziv: tw("types.uzastopni_izostanci"),
    },
    {
      value: "nepredano",
      naziv: tw("types.nepredano"),
    },
    {
      value: "dorada_bez_predaje",
      naziv: tw("types.dorada_bez_predaje"),
    },
    {
      value: "bodovi_rizik",
      naziv: tw("types.bodovi_rizik"),
    },
  ] as const;

  const vrstaUpozorenja = vrsteUpozorenja.find(
    ({ value }) => value === upozorenjeParam,
  )?.value;

  const upozorenje =
    upozorenjeParam === "1" || vrstaUpozorenja
      ? upozorenjeParam
      : "";

  const { studenti, grupe } = await upit(async (tx) => ({
    studenti: await studentiKolegija(tx, kolegijId, ispisani),
    grupe: await grupeKolegija(tx, kolegijId),
  }));

  const filtrirani = studenti.filter((s) => {
    if (grupa && s.grupa_p !== grupa && s.grupa_v !== grupa) {
      return false;
    }

    if (ispod) {
      const p =
        s.dolaznost_p !== null &&
        s.prag_p !== null &&
        s.dolaznost_p < s.prag_p;

      const v =
        s.dolaznost_v !== null &&
        s.prag_v !== null &&
        s.dolaznost_v < s.prag_v;

      if (!p && !v) return false;
    }

    if (upozorenje === "1") {
      if (s.broj_upozorenja === null || s.broj_upozorenja === 0) {
        return false;
      }
    }

    if (
      vrstaUpozorenja &&
      !s.vrste_upozorenja?.includes(vrstaUpozorenja)
    ) {
      return false;
    }

    if (
      q &&
      ![s.ime, s.prezime, s.jmbag, s.email].some((x) =>
        x.toLowerCase().includes(q),
      )
    ) {
      return false;
    }

    return true;
  });

  const putanjaStudenti = `/nastava/${kolegijId}/studenti`;

  return (
    <>
      <form
        className="mb-4 flex flex-wrap items-end gap-3"
        action={putanjaStudenti}
        method="get"
      >
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">{t("search")}</span>
          <input
            name="q"
            defaultValue={q}
            placeholder={t("searchPlaceholder")}
            className="rounded-md border border-rub bg-povrsina px-3 py-2"
          />
        </label>

        <Odabir oznaka={t("group")} name="grupa" defaultValue={grupa}>
          <option value="">{t("allGroups")}</option>
          {grupe.map((g) => (
            <option key={g.id} value={g.naziv}>
              {g.naziv}
            </option>
          ))}
        </Odabir>

        <Odabir
          oznaka={t("warningFilter")}
          name="upozorenje"
          defaultValue={upozorenje}
        >
          <option value="">{t("allStudents")}</option>
          <option value="1">{t("withWarnings")}</option>

          {vrsteUpozorenja.map(({ value, naziv }) => (
            <option key={value} value={value}>
              {naziv}
            </option>
          ))}
        </Odabir>

        <label className="flex items-center gap-2 pb-2 text-sm">
          <input
            type="checkbox"
            name="ispod"
            value="1"
            defaultChecked={ispod}
          />
          {t("belowThreshold")}
        </label>

        <label className="flex items-center gap-2 pb-2 text-sm">
          <input
            type="checkbox"
            name="ispisani"
            value="1"
            defaultChecked={ispisani}
          />
          {t("includeWithdrawn")}
        </label>

        <button
          type="submit"
          className="rounded-md border border-rub bg-povrsina px-3 py-2 text-sm"
        >
          {t("filter")}
        </button>

        <Link
          href={putanjaStudenti}
          className="inline-flex items-center justify-center rounded-md border border-rub bg-povrsina px-3 py-2 text-sm"
        >
          {t("reset")}
        </Link>
      </form>

      <p className="mb-2 text-sm text-tekst-slab">
        {t("resultsCount", {
          filtered: filtrirani.length,
          total: studenti.length,
        })}
      </p>

      <Tablica>
        <thead>
          <tr>
            <th>{t("studentName")}</th>
            <th>{t("jmbag")}</th>
            <th>{t("lectureGroup")}</th>
            <th>{t("exerciseGroup")}</th>
            <th>{t("lectureAttendance")}</th>
            <th>{t("exerciseAttendance")}</th>
            <th>{t("pointsProgress")}</th>
            <th>{t("warningCount")}</th>
            <th>{t("lastLogin")}</th>
          </tr>
        </thead>

        <tbody>
          {filtrirani.map((s) => (
            <tr
              key={s.student_id}
              className={
                s.status === "ispisan" ? "text-tekst-slab" : undefined
              }
            >
              <td>
                <Link
                  className="font-medium hover:underline"
                  href={`${putanjaStudenti}/${s.student_id}`}
                >
                  {s.prezime} {s.ime}
                </Link>

                {s.status === "ispisan" && ` ${t("withdrawn")}`}
              </td>

              <td className="tabular-nums">{s.jmbag}</td>
              <td>{s.grupa_p ?? "—"}</td>
              <td>{s.grupa_v ?? "—"}</td>

              <td>
                <Postotak
                  vrijednost={s.dolaznost_p}
                  prag={s.prag_p}
                />
              </td>

              <td>
                <Postotak
                  vrijednost={s.dolaznost_v}
                  prag={s.prag_v}
                />
              </td>

              <td className="tabular-nums">
                {s.bodovi_prihvaceni !== null &&
                s.prag_bodova !== null
                  ? `${formatBroj(s.bodovi_prihvaceni, jezik)} / ${formatBroj(s.prag_bodova, jezik)}`
                  : "—"}
              </td>

              <td className="tabular-nums">
                {s.broj_upozorenja === null ? (
                  "—"
                ) : s.broj_upozorenja > 0 ? (
                  <span className="inline-flex min-w-7 items-center justify-center rounded-full border border-rub px-2 py-0.5 text-xs font-medium">
                    {s.broj_upozorenja}
                  </span>
                ) : (
                  "0"
                )}
              </td>

              <td className="text-tekst-slab">
                {s.zadnja_prijava
                  ? formatDatum(s.zadnja_prijava, jezik)
                  : t("never")}
              </td>
            </tr>
          ))}

          {filtrirani.length === 0 && (
            <tr>
              <td colSpan={9} className="text-tekst-slab">
                {t("empty")}
              </td>
            </tr>
          )}
        </tbody>
      </Tablica>
    </>
  );
}