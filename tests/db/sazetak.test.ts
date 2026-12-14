
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from "vitest";

import { sql } from "kysely";

import { sazetakKolegija } from "@/lib/servisi/sazetak";

import {
  novoOkruzenje,
  type Okruzenje,
} from "./pomocnici";

import { postaviScenuAnalitika } from "./scena-analitika";

type ScenaAnalitika = Awaited<
  ReturnType<typeof postaviScenuAnalitika>
>;

const DAN = 24 * 60 * 60 * 1000;
const TRAJANJE_TERMINA = 90 * 60 * 1000;

const VRSTE = [
  "dolaznost_ispod_praga",
  "dolaznost_rizik",
  "uzastopni_izostanci",
  "nepredano",
  "dorada_bez_predaje",
  "bodovi_rizik",
] as const;

type VrstaUpozorenja = (typeof VRSTE)[number];

let o: Okruzenje;
let s: ScenaAnalitika;

beforeAll(async () => {
  o = await novoOkruzenje();
  s = await postaviScenuAnalitika(o);
});

afterAll(async () => {
  await o.zatvori();
});

/**
 * Adds historical absences for a student in a group.
 */
async function dodajIzostanke(
  grupaId: string,
  studentId: string,
  broj: number,
) {
  for (let i = 1; i <= broj; i++) {
    const pocetak = new Date(
      Date.now() - (broj - i + 1) * DAN,
    );

    const termin = await o.vlasnik
      .insertInto("termin")
      .values({
        kolegij_id: s.K1,
        grupa_id: grupaId,
        pocetak,
        kraj: new Date(
          pocetak.getTime() + TRAJANJE_TERMINA,
        ),
        evidencija_spremljena_at: sql<Date>`now()`,
      })
      .returning("id")
      .executeTakeFirstOrThrow();

    await o.vlasnik
      .insertInto("dolazak")
      .values({
        termin_id: termin.id,
        student_id: studentId,
        status: "odsutan",
      })
      .execute();
  }
}

/**
 * Compares the summary aggregates with the underlying views
 * using the same authenticated user and RLS context.
 */
async function provjeriOpseg(
  korisnikId: string,
  ocekivaniStudenti?: string[],
) {
  const rezultat = await o.kao(
    korisnikId,
    async (tx) => {
      const sazetak = await sazetakKolegija(
        tx,
        s.K1,
      );

      const upozorenja = await tx
        .selectFrom("v_upozorenja")
        .select("vrsta")
        .where("kolegij_id", "=", s.K1)
        .execute();

      const bodovi = await tx
        .selectFrom("v_bodovi")
        .select([
          "student_id",
          "zadovoljava",
          "rizik",
        ])
        .where("kolegij_id", "=", s.K1)
        .execute();

      return {
        sazetak,
        upozorenja,
        bodovi,
      };
    },
  );

  const upozorenjaPoVrsti = Object.fromEntries(
    VRSTE.map((vrsta) => [
      vrsta,
      rezultat.upozorenja.filter(
        (u) => u.vrsta === vrsta,
      ).length,
    ]),
  ) as Record<VrstaUpozorenja, number>;

  expect(
    rezultat.sazetak.upozorenja,
  ).toEqual(upozorenjaPoVrsti);

  const bodoviOcekivani = {
    ukupno: rezultat.bodovi.length,

    zadovoljava: rezultat.bodovi.filter(
      (b) => b.zadovoljava === true,
    ).length,

    rizik: rezultat.bodovi.filter(
      (b) => b.rizik === true,
    ).length,
  };

  expect(rezultat.sazetak.bodovi).toEqual(
    bodoviOcekivani,
  );

  // The general student count must respect the same
  // analytics scope as the points view.
  expect(rezultat.sazetak.broj_studenata).toBe(
    rezultat.bodovi.length,
  );

  if (ocekivaniStudenti) {
    expect(
      new Set(
        rezultat.bodovi.map((b) => b.student_id),
      ),
    ).toEqual(new Set(ocekivaniStudenti));
  }

  return rezultat.sazetak;
}

describe("sazetakKolegija", () => {
  it("računa upozorenja i bodove unutar analitičkog opsega korisnika", async () => {
    // --------------------------------------------------
    // 1. PREPARACIÓN DE LA ESCENA
    // --------------------------------------------------

    await o.vlasnik
      .updateTable("pravila_prolaza")
      .set({
        min_dolaznost_vjezbi: 50,
        min_bodova: 7,
        planirano_bodova: null,
      })
      .where("kolegij_id", "=", s.K1)
      .execute();

    // S1 belongs to V1 and S2 belongs to V2.
    await dodajIzostanke(
      s.G.V1,
      s.S1.student,
      3,
    );

    await dodajIzostanke(
      s.G.V2,
      s.S2.student,
      3,
    );

    // --------------------------------------------------
    // 2. PRIMERA CONFIGURACIÓN: PUNTOS SUFICIENTES
    // --------------------------------------------------

    const nastavnik = await provjeriOpseg(
      s.N.korisnik,
    );

    expect(
      nastavnik.bodovi.zadovoljava,
    ).toBeGreaterThan(0);

    expect(nastavnik.bodovi.rizik).toBe(0);

    // Assistant A only sees V1 students.
    const asistentA = await provjeriOpseg(
      s.A.korisnik,
      [s.S1.student],
    );

    // Assistant B only sees V2 students.
    const asistentB = await provjeriOpseg(
      s.B.korisnik,
      [s.S2.student],
    );

    expect(
      asistentA.bodovi.ukupno,
    ).toBe(1);

    expect(
      asistentB.bodovi.ukupno,
    ).toBe(1);

    // --------------------------------------------------
    // 3. SEGUNDA CONFIGURACIÓN: RIESGO DE PUNTOS
    // --------------------------------------------------

    await o.vlasnik
      .updateTable("pravila_prolaza")
      .set({
        min_bodova: 50,
        planirano_bodova: 60,
      })
      .where("kolegij_id", "=", s.K1)
      .execute();

    const nastavnikRizik = await provjeriOpseg(
      s.N.korisnik,
    );

    expect(
      nastavnikRizik.bodovi.rizik,
    ).toBeGreaterThan(0);

    expect(
      nastavnikRizik.upozorenja.bodovi_rizik,
    ).toBeGreaterThan(0);

    // S1 has lost points and is visible to assistant A.
    const asistentARizik = await provjeriOpseg(
      s.A.korisnik,
      [s.S1.student],
    );

    expect(
      asistentARizik.bodovi.rizik,
    ).toBe(1);

    // S2 has no assigned tasks and is visible to assistant B.
    const asistentBRizik = await provjeriOpseg(
      s.B.korisnik,
      [s.S2.student],
    );

    expect(
      asistentBRizik.bodovi.rizik,
    ).toBe(0);
  });
});