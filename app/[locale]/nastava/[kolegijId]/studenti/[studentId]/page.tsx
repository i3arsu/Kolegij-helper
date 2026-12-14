
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { sql } from "kysely";

import { Link } from "@/i18n/navigation";
import {
  Gumb,
  Kartica,
  Oznaka,
  Tablica,
  TrakaPostotka,
} from "@/components/ui";

import { ulogaNaKolegiju, upit } from "@/lib/auth/guard";

import {
  formatDatum,
  formatDatumDan,
  formatVrijeme,
  isoDatum,
} from "@/lib/domena/vrijeme";

import { dolasciStudenta } from "@/lib/servisi/termini";
import { grupeKolegija } from "@/lib/servisi/uvoz";
import { analitikaProfilaStudenta } from "@/lib/servisi/profil-studenta";

import { statusUpisaAkcija } from "./akcije";
import { PromjenaGrupe, ResetLozinke } from "./komponente";

export default async function ProfilStudenta({
  params,
  searchParams,
}: PageProps<"/[locale]/nastava/[kolegijId]/studenti/[studentId]">) {
  const { kolegijId, studentId, locale } = await params;
  const sp = await searchParams;

  const jezik = locale === "en" ? "en" : "hr";
  const sve = sp.sve === "1";

  const putanjaProfila =
    `/nastava/${kolegijId}/studenti/${studentId}`;

  if (!/^[0-9a-f-]{36}$/i.test(studentId)) {
    notFound();
  }

  const [tekst, tekstUpozorenja] = await Promise.all([
    getTranslations("teacherStudentProfile"),
    getTranslations("warnings"),
  ]);

  const uloga = await ulogaNaKolegiju(kolegijId);

  // --------------------------------------------------
  // 1. PODACI O STUDENTU
  // --------------------------------------------------

  const podaci = await upit(async (tx) => {
    const student = await tx
      .selectFrom("student as s")
      .innerJoin("upis as u", (j) =>
        j
          .onRef("u.student_id", "=", "s.id")
          .on("u.kolegij_id", "=", kolegijId),
      )
      .innerJoin("korisnik as k", "k.id", "s.korisnik_id")
      .select([
        "s.id",
        "s.jmbag",
        "s.ime",
        "s.prezime",
        "k.email",
        "k.zadnja_prijava",
        "u.id as upis_id",
        "u.status",
      ])
      .where("s.id", "=", studentId)
      .executeTakeFirst();

    if (!student) return null;

    // --------------------------------------------------
    // 2. POVIJEST ČLANSTVA U GRUPAMA
    // --------------------------------------------------

    const { rows: clanstva } = await sql<{
      naziv: string;
      tip: string;
      od: Date | null;
      do: Date | null;
    }>`
      select
        g.naziv,
        cg.tip,
        lower(cg.vrijedi) as od,
        upper(cg.vrijedi) as "do"
      from clanstvo_grupe cg
      join grupa g on g.id = cg.grupa_id
      where cg.upis_id = ${student.upis_id}
      order by lower(cg.vrijedi) nulls first
    `.execute(tx);

    // --------------------------------------------------
    // 3. DOLAZNOST
    // --------------------------------------------------

    const dolaznost = await tx
      .selectFrom("v_dolaznost")
      .selectAll()
      .where("kolegij_id", "=", kolegijId)
      .where("student_id", "=", studentId)
      .execute();

    // --------------------------------------------------
    // 4. DODATNI PODACI
    // --------------------------------------------------

    return {
      student,
      clanstva,
      dolaznost,
      dolasci: await dolasciStudenta(
        tx,
        kolegijId,
        studentId,
      ),
      grupe: await grupeKolegija(
        tx,
        kolegijId,
      ),
      analitika: await analitikaProfilaStudenta(
        tx,
        kolegijId,
        studentId,
        sve,
      ),
    };
  });

  if (!podaci) notFound();

  const {
    student,
    clanstva,
    dolaznost,
    dolasci,
    grupe,
    analitika,
  } = podaci;

  // --------------------------------------------------
  // 5. POMOĆNE FUNKCIJE
  // --------------------------------------------------

  const zaTip = (tip: string) =>
    dolaznost.find((d) => d.tip === tip);

  const formatBroj = (vrijednost: number | null) =>
    vrijednost === null
      ? "—"
      : new Intl.NumberFormat(jezik, {
          maximumFractionDigits: 2,
        }).format(vrijednost);

  const prevediStatus = (status: string) => {
    switch (status) {
      case "prisutan":
        return tekst("statuses.present");

      case "opravdano":
        return tekst("statuses.excused");

      case "odsutan":
        return tekst("statuses.absent");

      default:
        return status;
    }
  };

  const prevediStatusZadatka = (status: string | null) => {
    switch (status) {
      case "nije_predano":
        return tekst("taskStatuses.notSubmitted");

      case "predano":
        return tekst("taskStatuses.submitted");

      case "vraceno_na_doradu":
        return tekst("taskStatuses.revision");

      case "prihvaceno":
        return tekst("taskStatuses.accepted");

      default:
        return status ?? "—";
    }
  };

  // --------------------------------------------------
  // 6. PRIJEVOD VRSTA UPOZORENJA
  // --------------------------------------------------

  const nazivUpozorenja = (vrsta: string) => {
    switch (vrsta) {
      case "dolaznost_ispod_praga":
        return tekstUpozorenja("types.dolaznost_ispod_praga");

      case "dolaznost_rizik":
        return tekstUpozorenja("types.dolaznost_rizik");

      case "uzastopni_izostanci":
        return tekstUpozorenja("types.uzastopni_izostanci");

      case "nepredano":
        return tekstUpozorenja("types.nepredano");

      case "dorada_bez_predaje":
        return tekstUpozorenja("types.dorada_bez_predaje");

      case "bodovi_rizik":
        return tekstUpozorenja("types.bodovi_rizik");

      default:
        return vrsta;
    }
  };

  const detaljiUpozorenja = (
    u: (typeof analitika.upozorenja)[number],
  ) => {
    const vrijednost = formatBroj(u.vrijednost);

    switch (u.vrsta) {
      case "dolaznost_ispod_praga":
      case "dolaznost_rizik":
        return u.prag !== null
          ? tekstUpozorenja("details.attendance", {
              value: vrijednost,
              threshold: formatBroj(u.prag),
            })
          : tekstUpozorenja("details.attendanceValueOnly", {
              value: vrijednost,
            });

      case "uzastopni_izostanci":
        return tekstUpozorenja("details.consecutiveAbsences", {
          count: u.vrijednost ?? 0,
        });

      case "nepredano":
        return tekstUpozorenja("details.notSubmitted", {
          assignment:
            u.zadatak_naslov ??
            tekstUpozorenja("unknownAssignment"),
          days: vrijednost,
        });

      case "dorada_bez_predaje":
        return tekstUpozorenja("details.revisionOverdue", {
          assignment:
            u.zadatak_naslov ??
            tekstUpozorenja("unknownAssignment"),
          days: vrijednost,
        });

      case "bodovi_rizik":
        return tekstUpozorenja("details.pointsLost", {
          points: vrijednost,
        });

      default:
        return "";
    }
  };

  // --------------------------------------------------
  // 7. PRIJEVOD DOGAĐAJA KRONOLOGIJE
  // --------------------------------------------------

  const nazivDogadaja = (vrsta: string | null) => {
    switch (vrsta) {
      case "dolazak":
        return tekst("timeline.types.attendance");

      case "predaja":
        return tekst("timeline.types.submission");

      case "povratna_informacija":
        return tekst("timeline.types.feedback");

      case "produljenje":
        return tekst("timeline.types.extension");

      case "promjena_grupe":
        return tekst("timeline.types.groupChange");

      default:
        return vrsta ?? "—";
    }
  };

  const detaljiDogadaja = (
    d: (typeof analitika.vremenskaCrta)[number],
  ) => {
    switch (d.vrsta) {
      case "dolazak":
        return [
          d.grupa,
          d.tema,
          d.status
            ? prevediStatus(d.status)
            : null,
        ]
          .filter(Boolean)
          .join(" · ");

      case "predaja":
        return [
          d.broj !== null
            ? tekst("timeline.version", {
                number: d.broj,
              })
            : null,
          d.kasni
            ? tekst("timeline.late")
            : null,
        ]
          .filter(Boolean)
          .join(" · ");

      case "povratna_informacija": {
        const odluka =
          d.status === "prihvaceno"
            ? tekst("taskStatuses.accepted")
            : d.status === "vraceno_na_doradu"
              ? tekst("taskStatuses.revision")
              : d.status;

        return [
          odluka,
          d.broj !== null
            ? tekst("timeline.version", {
                number: d.broj,
              })
            : null,
          d.bodovi !== null
            ? tekst("timeline.points", {
                points: formatBroj(d.bodovi),
              })
            : null,
        ]
          .filter(Boolean)
          .join(" · ");
      }

      case "produljenje":
        return d.datum
          ? tekst("timeline.newDeadline", {
              date: formatDatum(d.datum, jezik),
            })
          : "";

      case "promjena_grupe":
        return d.grupa ?? "";

      default:
        return "";
    }
  };

  // --------------------------------------------------
  // 8. PRIKAZ PROFILA
  // --------------------------------------------------

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">

        {/* OSOBNI PODACI */}

        <Kartica
          naslov={
            <>
              {student.prezime} {student.ime}

              {student.status === "ispisan" && (
                <Oznaka ton="upozorenje">
                  {tekst("withdrawn")}
                </Oznaka>
              )}
            </>
          }
        >
          <dl className="grid grid-cols-2 gap-2 text-sm">
            <dt className="text-tekst-slab">
              {tekst("jmbag")}
            </dt>
            <dd className="tabular-nums">
              {student.jmbag}
            </dd>

            <dt className="text-tekst-slab">
              {tekst("email")}
            </dt>
            <dd>{student.email}</dd>

            <dt className="text-tekst-slab">
              {tekst("lastLogin")}
            </dt>
            <dd>
              {student.zadnja_prijava
                ? formatDatum(student.zadnja_prijava, jezik)
                : tekst("never")}
            </dd>
          </dl>
        </Kartica>

        {/* BODOVI */}

        <Kartica naslov={tekst("points.title")}>
          {analitika.bodovi ? (
            <>
              <dl className="grid gap-3 sm:grid-cols-3">
                <div>
                  <dt className="text-sm text-tekst-slab">
                    {tekst("points.accepted")}
                  </dt>
                  <dd className="mt-1 text-xl font-semibold tabular-nums">
                    {formatBroj(
                      analitika.bodovi.prihvaceno,
                    )}
                  </dd>
                </div>

                <div>
                  <dt className="text-sm text-tekst-slab">
                    {tekst("points.provisional")}
                  </dt>
                  <dd className="mt-1 text-xl font-semibold tabular-nums">
                    {formatBroj(
                      analitika.bodovi.privremeno,
                    )}
                  </dd>
                </div>

                <div>
                  <dt className="text-sm text-tekst-slab">
                    {tekst("points.minimum")}
                  </dt>
                  <dd className="mt-1 text-xl font-semibold tabular-nums">
                    {formatBroj(
                      analitika.bodovi.min_bodova,
                    )}
                  </dd>
                </div>
              </dl>

              {analitika.bodovi.zadovoljava !== null && (
                <p className="mt-4 text-sm">
                  {analitika.bodovi.zadovoljava
                    ? tekst("points.meetsThreshold")
                    : tekst("points.belowThreshold")}
                </p>
              )}
            </>
          ) : (
            <p className="text-sm text-tekst-slab">
              {tekst("analyticsUnavailable")}
            </p>
          )}
        </Kartica>

        {/* ZADACI */}

        <Kartica naslov={tekst("tasks.title")}>
          {analitika.zadaci.length > 0 ? (
            <Tablica>
              <thead>
                <tr>
                  <th>{tekst("tasks.assignment")}</th>
                  <th>{tekst("tasks.status")}</th>
                  <th>{tekst("tasks.points")}</th>
                  <th>{tekst("tasks.deadline")}</th>
                </tr>
              </thead>

              <tbody>
                {analitika.zadaci.map((z) => (
                  <tr key={z.id}>
                    <td className="font-medium">
                      {z.naslov}
                    </td>

                    <td>
                      {prevediStatusZadatka(z.status)}

                      {z.kasni && (
                        <span className="ml-1 text-xs text-tekst-slab">
                          · {tekst("timeline.late")}
                        </span>
                      )}
                    </td>

                    <td className="tabular-nums whitespace-nowrap">
                      {z.bodovi !== null
                        ? `${formatBroj(Number(z.bodovi))} / ${formatBroj(Number(z.max_bodova))}`
                        : `— / ${formatBroj(Number(z.max_bodova))}`}
                    </td>

                    <td className="whitespace-nowrap">
                      {z.rok_efektivni
                        ? formatDatum(z.rok_efektivni, jezik)
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Tablica>
          ) : (
            <p className="text-sm text-tekst-slab">
              {tekst("tasks.noTasks")}
            </p>
          )}
        </Kartica>

        {/* UPOZORENJA */}

        <Kartica naslov={tekst("warnings.title")}>
          {analitika.upozorenja.length > 0 ? (
            <ul className="space-y-3">
              {analitika.upozorenja.map((u, i) => (
                <li
                  key={`${u.vrsta}-${u.tip ?? "general"}-${u.zadatak_id ?? "none"}-${i}`}
                  className="border-b border-rub pb-3 last:border-0 last:pb-0"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Oznaka ton="upozorenje">
                      {nazivUpozorenja(u.vrsta)}
                    </Oznaka>

                    <span className="text-xs text-tekst-slab">
                      {u.od
                        ? formatDatum(u.od, jezik)
                        : tekstUpozorenja("noDate")}
                    </span>
                  </div>

                  <p className="mt-2 text-sm">
                    {detaljiUpozorenja(u)}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-tekst-slab">
              {tekst("warnings.empty")}
            </p>
          )}
        </Kartica>

        {/* KRONOLOGIJA */}

        <Kartica naslov={tekst("timeline.title")}>
          {analitika.vremenskaCrta.length > 0 ? (
            <ol className="space-y-4">
              {analitika.vremenskaCrta.map((d, i) => {
                const detalji = detaljiDogadaja(d);

                return (
                  <li
                    key={`${d.vrijeme?.getTime() ?? "none"}-${d.vrsta}-${i}`}
                    className="relative border-l border-rub pl-4 pb-2 last:border-l-0"
                  >
                    <span className="absolute -left-1 top-1 h-2 w-2 rounded-full bg-tekst-slab" />

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-sm">
                        {nazivDogadaja(d.vrsta)}
                      </span>

                      <span className="text-xs text-tekst-slab">
                        {d.vrijeme
                          ? `${formatDatumDan(d.vrijeme, jezik)} ${formatVrijeme(d.vrijeme)}`
                          : "—"}
                      </span>
                    </div>

                    {d.zadatak_naslov && (
                      <p className="mt-1 text-sm">
                        {d.zadatak_naslov}
                      </p>
                    )}

                    {detalji && (
                      <p className="mt-1 text-sm text-tekst-slab">
                        {detalji}
                      </p>
                    )}
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="text-sm text-tekst-slab">
              {tekst("timeline.empty")}
            </p>
          )}

          <div className="mt-4 border-t border-rub pt-3">
            <Link
              href={
                sve
                  ? putanjaProfila
                  : `${putanjaProfila}?sve=1`
              }
              className="text-sm font-medium underline underline-offset-4"
            >
              {sve
                ? tekst("timeline.showRecent")
                : tekst("timeline.showAll")}
            </Link>
          </div>
        </Kartica>

        {/* DOLAZNOST */}

        <Kartica naslov={tekst("attendance")}>
          <div className="mb-4 grid gap-3 sm:grid-cols-2">
            {(["predavanje", "vjezbe"] as const).map((tip) => {
              const d = zaTip(tip);

              return (
                <TrakaPostotka
                  key={tip}
                  oznaka={`${tip === "predavanje" ? tekst("lectures") : tekst("exercises")} (${d ? `${d.prisutan}/${d.odrzano}` : "0/0"})`}
                  postotak={
                    d?.postotak != null
                      ? Number(d.postotak)
                      : null
                  }
                  prag={
                    d?.prag != null
                      ? Number(d.prag)
                      : null
                  }
                />
              );
            })}
          </div>

          <Tablica>
            <thead>
              <tr>
                <th>{tekst("session")}</th>
                <th>{tekst("group")}</th>
                <th>{tekst("topic")}</th>
                <th>{tekst("status")}</th>
              </tr>
            </thead>

            <tbody>
              {dolasci.map((d) => (
                <tr
                  key={d.termin_id}
                  className={
                    d.otkazan
                      ? "text-tekst-slab line-through"
                      : undefined
                  }
                >
                  <td>
                    {formatDatumDan(d.pocetak, jezik)}{" "}
                    {formatVrijeme(d.pocetak)}
                  </td>

                  <td>
                    {d.grupa}
                    {d.gost && ` (${tekst("guest")})`}
                  </td>

                  <td>{d.tema ?? ""}</td>

                  <td>
                    {d.otkazan ? (
                      tekst("cancelled")
                    ) : !d.evidentirano ? (
                      <span className="text-tekst-slab">
                        {tekst("notRecorded")}
                      </span>
                    ) : (
                      <Oznaka
                        ton={
                          d.status === "prisutan"
                            ? "uspjeh"
                            : d.status === "opravdano"
                              ? "upozorenje"
                              : "greska"
                        }
                      >
                        {prevediStatus(d.status ?? "odsutan")}
                      </Oznaka>
                    )}

                    {d.napomena && (
                      <span className="ml-2 text-xs text-tekst-slab">
                        {d.napomena}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </Tablica>
        </Kartica>
      </div>

      {/* DESNA KOLONA */}

      <div className="space-y-4">
        {/* GRUPE */}

        <Kartica naslov={tekst("groups")}>
          <ul className="space-y-1 text-sm">
            {clanstva.map((c, i) => (
              <li
                key={i}
                className={c.do ? "text-tekst-slab" : undefined}
              >
                {c.naziv} ({c.tip === "predavanje" ? "P" : "V"})

                {c.od &&
                  ` ${tekst("from")} ${formatDatum(c.od, jezik)}`}

                {c.do &&
                  ` ${tekst("to")} ${formatDatum(c.do, jezik)}`}
              </li>
            ))}
          </ul>

          {uloga === "nastavnik" && (
            <div className="mt-4 border-t border-rub pt-4">
              <PromjenaGrupe
                kolegijId={kolegijId}
                upisId={student.upis_id}
                grupe={grupe}
                danas={isoDatum(new Date())}
              />
            </div>
          )}
        </Kartica>

        {/* RAČUN I UPIS */}

        {uloga === "nastavnik" && (
          <Kartica naslov={tekst("accountAndEnrollment")}>
            <div className="flex flex-col gap-3">
              <ResetLozinke
                kolegijId={kolegijId}
                studentId={student.id}
              />

              <form
                action={statusUpisaAkcija.bind(
                  null,
                  kolegijId,
                  student.upis_id,
                  student.status === "aktivan"
                    ? "ispisan"
                    : "aktivan",
                  locale,
                )}
              >
                <Gumb
                  varijanta={
                    student.status === "aktivan"
                      ? "opasni"
                      : "sekundarni"
                  }
                  className="w-full"
                >
                  {student.status === "aktivan"
                    ? tekst("markWithdrawn")
                    : tekst("restoreActive")}
                </Gumb>
              </form>
            </div>
          </Kartica>
        )}
      </div>
    </div>
  );
}