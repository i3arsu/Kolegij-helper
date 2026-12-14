
import { getTranslations } from "next-intl/server";

import { Link } from "@/i18n/navigation";
import { Kartica } from "@/components/ui";
import { upit } from "@/lib/auth/guard";
import {
  formatDatumDan,
  formatVrijeme,
} from "@/lib/domena/vrijeme";
import type { VrstaUpozorenja } from "@/lib/servisi/upozorenja";
import { sazetakKolegija } from "@/lib/servisi/sazetak";

const VRSTE_UPozORENJA = [
  "dolaznost_ispod_praga",
  "dolaznost_rizik",
  "uzastopni_izostanci",
  "nepredano",
  "dorada_bez_predaje",
  "bodovi_rizik",
] as const satisfies readonly VrstaUpozorenja[];

export default async function Sazetak({
  params,
}: PageProps<"/[locale]/nastava/[kolegijId]">) {
  const { kolegijId, locale } = await params;

  const [tekst, tekstUpozorenja] = await Promise.all([
    getTranslations("teacherCourse"),
    getTranslations("warnings"),
  ]);

  const s = await upit((tx) =>
    sazetakKolegija(tx, kolegijId),
  );

  const osnova = `/nastava/${kolegijId}`;

  const localeBrojeva =
    locale === "en" ? "en-GB" : "hr-HR";

  const jezikDatuma =
    locale === "en" ? "en" : "hr";

  const brojka = (v: number | null) =>
    v === null
      ? "—"
      : `${v.toLocaleString(localeBrojeva)} %`;

  const brojNeevidentiranih =
    `${s.neevidentirani.length}${
      s.neevidentirani.length === 6 ? "+" : ""
    }`;

  const ukupnoUpozorenja = Object.values(
    s.upozorenja,
  ).reduce((ukupno, broj) => ukupno + broj, 0);

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Kartica naslov={tekst("summaryTitle")}>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-tekst-slab">
              {tekst("students")}
            </dt>
            <dd className="text-2xl font-semibold">
              {s.broj_studenata}
            </dd>
          </div>

          <div />

          <div>
            <dt className="text-tekst-slab">
              {tekst("averageLectureAttendance")}
            </dt>
            <dd className="text-2xl font-semibold">
              {brojka(s.prosjek_p)}
            </dd>
          </div>

          <div>
            <dt className="text-tekst-slab">
              {tekst("averageExerciseAttendance")}
            </dt>
            <dd className="text-2xl font-semibold">
              {brojka(s.prosjek_v)}
            </dd>
          </div>
        </dl>
      </Kartica>

      <Kartica naslov={tekst("warnings")}>
        <div className="space-y-3">
          <ul className="space-y-2 text-sm">
            {VRSTE_UPozORENJA.map((vrsta) => (
              <li key={vrsta}>
                <Link
                  className="flex items-center justify-between gap-3 hover:underline"
                  href={`${osnova}/upozorenja?vrsta=${vrsta}`}
                >
                  <span>
                    {tekstUpozorenja(`types.${vrsta}`)}
                  </span>

                  <span className="font-semibold tabular-nums">
                    {s.upozorenja[vrsta]}
                  </span>
                </Link>
              </li>
            ))}
          </ul>

          {ukupnoUpozorenja === 0 && (
            <p className="text-sm text-tekst-slab">
              {tekst("noWarnings")}
            </p>
          )}

          {s.neevidentirani.length > 0 && (
            <p className="border-t border-rub pt-3 text-sm text-tekst-slab">
              {tekst("pastSessionsWithoutRecords", {
                count: brojNeevidentiranih,
              })}
            </p>
          )}
        </div>
      </Kartica>

      <Kartica naslov={tekst("pointsTitle")}>
        <div className="space-y-3">
          <p className="text-sm">
            {tekst("pointsSummary", {
              qualified: s.bodovi.zadovoljava,
              total: s.bodovi.ukupno,
            })}
          </p>

          <Link
            className="text-sm font-medium underline hover:no-underline"
            href={`${osnova}/upozorenja?vrsta=bodovi_rizik`}
          >
            {tekst("pointsAtRisk", {
              count: s.bodovi.rizik,
            })}
          </Link>
        </div>
      </Kartica>

      <Kartica naslov={tekst("upcomingSessions")}>
        {s.sljedeci.length === 0 ? (
          <p className="text-sm text-tekst-slab">
            {tekst("noScheduledSessions")}
          </p>
        ) : (
          <ul className="space-y-1 text-sm">
            {s.sljedeci.map((termin) => (
              <li key={termin.id}>
                <Link
                  className="hover:underline"
                  href={`${osnova}/termini/${termin.id}`}
                >
                  {formatDatumDan(
                    termin.pocetak,
                    jezikDatuma,
                  )}{" "}
                  {formatVrijeme(termin.pocetak)} ·{" "}
                  {termin.grupa}
                  {termin.tema
                    ? ` · ${termin.tema}`
                    : ""}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Kartica>

      <Kartica naslov={tekst("missingAttendance")}>
        {s.neevidentirani.length === 0 ? (
          <p className="text-sm text-tekst-slab">
            {tekst("allPastSessionsRecorded")}
          </p>
        ) : (
          <ul className="space-y-1 text-sm">
            {s.neevidentirani.map((termin) => (
              <li key={termin.id}>
                <Link
                  className="text-upozorenje hover:underline"
                  href={`${osnova}/termini/${termin.id}`}
                >
                  {formatDatumDan(
                    termin.pocetak,
                    jezikDatuma,
                  )}{" "}
                  {formatVrijeme(termin.pocetak)} ·{" "}
                  {termin.grupa}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Kartica>
    </div>
  );
}