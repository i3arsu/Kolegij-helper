import { sql } from "kysely";
import { createTranslator } from "next-intl";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { jezikIz } from "@/i18n/obrazac";
import en from "@/messages/en.json";
import hr from "@/messages/hr.json";
import {
  dohvatiProfil,
  ulogaNaKolegiju,
  upit,
} from "@/lib/auth/guard";
import type { Prevoditelj } from "@/lib/i18n/prevoditelj";
import { zaglavljePreuzimanja } from "@/lib/datoteke/zaglavlje-preuzimanja";
import { uCsv } from "@/lib/izvoz/csv";
import {
  izvozDolaznosti,
  izvozSazetka,
} from "@/lib/servisi/izvoz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Jezik = "hr" | "en";
type ProstorPoruka = "export" | "fileDownload";

type ParametriRute = {
  params: Promise<{ kolegijId: string }>;
};

function napraviPrevoditelj(
  jezik: Jezik,
  prostor: ProstorPoruka,
): Prevoditelj {
  const poruke = jezik === "en" ? en : hr;

  const t = createTranslator({
    locale: jezik,
    messages: poruke,
  });

  return (kljuc, vrijednosti) =>
    (t as unknown as Prevoditelj)(
      `${prostor}.${kljuc}`,
      vrijednosti,
    );
}

function redoviSazetka(
  podaci: Awaited<ReturnType<typeof izvozSazetka>>,
  t: Prevoditelj,
): (string | number | null)[][] {
  const zaglavlje: (string | number | null)[] = [
    t("summary.jmbag"),
    t("summary.surname"),
    t("summary.firstName"),
    t("summary.lectureGroup"),
    t("summary.labGroup"),
    t("summary.lectureAttendance"),
    t("summary.labAttendance"),
    ...podaci.zadaci.map((zadatak) => zadatak.naslov),
    t("summary.totalAccepted"),
    t("summary.currentlyPasses"),
  ];

  const redovi = podaci.studenti.map((student) => [
    student.jmbag,
    student.prezime,
    student.ime,
    student.grupa_predavanje,
    student.grupa_vjezbe,
    student.dolaznost_p,
    student.dolaznost_v,
    ...podaci.zadaci.map(
      (zadatak) =>
        student.bodovi_po_zadatku[zadatak.id] ?? null,
    ),
    student.ukupno_bodova,
    student.zadovoljava === null
      ? null
      : student.zadovoljava
        ? t("yes")
        : t("no"),
  ]);

  return [zaglavlje, ...redovi];
}

function prevediStatus(
  status: string | undefined,
  t: Prevoditelj,
): string | null {
  switch (status) {
    case "prisutan":
      return t("status.present");

    case "odsutan":
      return t("status.absent");

    case "opravdano":
      return t("status.excused");

    default:
      return null;
  }
}

function redoviDolaznosti(
  podaci: Awaited<ReturnType<typeof izvozDolaznosti>>,
  jezik: Jezik,
  t: Prevoditelj,
): (string | number | null)[][] {
  const formatDatuma = new Intl.DateTimeFormat(
    jezik === "hr" ? "hr-HR" : "en-GB",
    { dateStyle: "short" },
  );

  const zaglavlje: (string | number | null)[] = [
    t("attendance.jmbag"),
    t("attendance.surname"),
    t("attendance.firstName"),
    ...podaci.termini.map(
      (termin) =>
        `${formatDatuma.format(termin.pocetak)} - ${termin.grupa}`,
    ),
  ];

  const redovi = podaci.studenti.map((student) => [
    student.jmbag,
    student.prezime,
    student.ime,
    ...podaci.termini.map((termin) =>
      prevediStatus(
        student.dolaznosti[termin.id],
        t,
      ),
    ),
  ]);

  return [zaglavlje, ...redovi];
}

export async function GET(
  request: NextRequest,
  context: ParametriRute,
): Promise<Response> {
  const locale = jezikIz(
    request.nextUrl.searchParams.get("locale"),
  ) as Jezik;

  const t = napraviPrevoditelj(locale, "export");
  const tDatoteka = napraviPrevoditelj(locale, "fileDownload");

  const { kolegijId } = await context.params;

  if (!z.uuid().safeParse(kolegijId).success) {
    return new Response(null, { status: 404 });
  }

  let profil;

  try {
    profil = await dohvatiProfil();
  } catch (greska) {
    console.error("Greška pri provjeri sesije:", greska);

    return Response.json(
      { greska: tDatoteka("sessionCheckFailed") },
      { status: 500 },
    );
  }

  if (!profil) {
    return Response.json(
      { greska: tDatoteka("signInRequired") },
      { status: 401 },
    );
  }

  if (profil.moraPromijenitiLozinku) {
    return Response.json(
      { greska: tDatoteka("mustChangePassword") },
      { status: 403 },
    );
  }

  const vrsta = request.nextUrl.searchParams.get("vrsta");

  if (vrsta !== "sazetak" && vrsta !== "dolaznost") {
    return Response.json(
      { greska: t("invalidType") },
      { status: 400 },
    );
  }

  try {
    const uloga = await ulogaNaKolegiju(kolegijId);

    if (uloga !== "nastavnik" && uloga !== "asistent") {
      return new Response(null, { status: 404 });
    }

    const rezultat = await upit(async (tx) => {
      const kolegij = await tx
        .selectFrom("kolegij")
        .select([
          "sifra",
          sql<string>`to_char(current_date, 'YYYY-MM-DD')`.as("datum"),
        ])
        .where("id", "=", kolegijId)
        .executeTakeFirst();

      if (!kolegij) {
        return null;
      }

      const podaci =
        vrsta === "sazetak"
          ? await izvozSazetka(tx, kolegijId)
          : await izvozDolaznosti(tx, kolegijId);

      return {
        sifra: kolegij.sifra,
        datum: kolegij.datum,
        redovi:
          vrsta === "sazetak"
            ? redoviSazetka(
                podaci as Awaited<ReturnType<typeof izvozSazetka>>,
                t,
              )
            : redoviDolaznosti(
                podaci as Awaited<ReturnType<typeof izvozDolaznosti>>,
                locale,
                t,
              ),
      };
    });

    if (!rezultat) {
      return new Response(null, { status: 404 });
    }

    const csv = uCsv(rezultat.redovi, locale);

    const nazivDatoteke =
      `${rezultat.sifra}-${vrsta}-${rezultat.datum}.csv`;

    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition":
          zaglavljePreuzimanja(nazivDatoteke),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (greska) {
    console.error("Greška pri izvozu podataka:", greska);

    return Response.json(
      { greska: t("failed") },
      { status: 500 },
    );
  }
}