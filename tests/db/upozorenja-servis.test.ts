
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from "vitest";

import { sql } from "kysely";

import { upozorenjaKolegija } from "@/lib/servisi/upozorenja";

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

type StatusDolaska = "prisutan" | "odsutan";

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
 * Adds a held or future session to the selected group.
 * When a student and status are provided, attendance is recorded.
 */
async function dodajTermin(
  grupaId: string,
  pocetak: Date,
  studentId?: string,
  status?: StatusDolaska,
) {
  const termin = await o.vlasnik
    .insertInto("termin")
    .values({
      kolegij_id: s.K1,
      grupa_id: grupaId,
      pocetak,
      kraj: new Date(
        pocetak.getTime() + TRAJANJE_TERMINA,
      ),
      evidencija_spremljena_at: status
        ? sql<Date>`now()`
        : null,
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  if (studentId && status) {
    await o.vlasnik
      .insertInto("dolazak")
      .values({
        termin_id: termin.id,
        student_id: studentId,
        status,
      })
      .execute();
  }
}

/**
 * Adds historical absences for a student.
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

    await dodajTermin(
      grupaId,
      pocetak,
      studentId,
      "odsutan",
    );
  }
}

/**
 * Adds future sessions without attendance records.
 */
async function dodajBuduceTermine(
  grupaId: string,
  broj: number,
) {
  for (let i = 1; i <= broj; i++) {
    const pocetak = new Date(
      Date.now() + i * DAN,
    );

    await dodajTermin(grupaId, pocetak);
  }
}

describe("upozorenjaKolegija", () => {
  it("dohvaća obogaćena upozorenja i poštuje opseg nastavnika i asistenata", async () => {
    // --------------------------------------------------
    // 1. PREPARACIÓN DE LOS DATOS
    // --------------------------------------------------

    await o.vlasnik
      .updateTable("pravila_prolaza")
      .set({
        min_dolaznost_vjezbi: 50,
      })
      .where("kolegij_id", "=", s.K1)
      .execute();

    // S1 pertenece a V1 y ya tiene una presencia en la escena.
    // Dos ausencias adicionales: 1/3 = 33,3 %.
    await dodajIzostanke(
      s.G.V1,
      s.S1.student,
      2,
    );

    // Dos future sessions allow S1 to reach the 50% threshold.
    // The warning should therefore be dolaznost_ispod_praga,
    // not dolaznost_rizik.
    await dodajBuduceTermine(s.G.V1, 2);

    // S2 belongs to V2. Three absences generate an attendance warning.
    await dodajIzostanke(
      s.G.V2,
      s.S2.student,
      3,
    );

    // Read expected values directly from the owner connection.
    const student = await o.vlasnik
      .selectFrom("student")
      .select([
        "jmbag",
        "ime",
        "prezime",
      ])
      .where("id", "=", s.S1.student)
      .executeTakeFirstOrThrow();

    const grupaV1 = await o.vlasnik
      .selectFrom("grupa")
      .select("naziv")
      .where("id", "=", s.G.V1)
      .executeTakeFirstOrThrow();

    const zadatak = await o.vlasnik
      .selectFrom("zadatak")
      .select("naslov")
      .where(
        "id",
        "=",
        s.zadaci.propustenBezKasne,
      )
      .executeTakeFirstOrThrow();

    // --------------------------------------------------
    // 2. PROFESOR: DATOS COMPLETOS
    // --------------------------------------------------

    const nastavnik = await o.kao(
      s.N.korisnik,
      (tx) => upozorenjaKolegija(tx, s.K1),
    );

    expect(nastavnik.length).toBeGreaterThan(0);

    const studentIdsNastavnika = new Set(
      nastavnik.map((u) => u.student_id),
    );

    expect(studentIdsNastavnika).toContain(
      s.S1.student,
    );

    expect(studentIdsNastavnika).toContain(
      s.S2.student,
    );

    // --------------------------------------------------
    // 3. ASISTENCIA: DATOS ENRIQUECIDOS
    // --------------------------------------------------

    const upozorenjeDolaznosti = nastavnik.find(
      (u) =>
        u.student_id === s.S1.student &&
        u.vrsta === "dolaznost_ispod_praga",
    );

    expect(upozorenjeDolaznosti).toBeDefined();

    expect(upozorenjeDolaznosti).toMatchObject({
      student_id: s.S1.student,
      jmbag: student.jmbag,
      ime: student.ime,
      prezime: student.prezime,
      grupa_v_id: s.G.V1,
      grupa_v: grupaV1.naziv,
      vrsta: "dolaznost_ispod_praga",
      tip: "vjezbe",
      prag: 50,
    });

    expect(
      Number(upozorenjeDolaznosti?.vrijednost),
    ).toBeCloseTo(33.3, 1);

    // --------------------------------------------------
    // 4. TAREA: NOMBRE Y DATOS RELACIONADOS
    // --------------------------------------------------

    const upozorenjeZadatka = nastavnik.find(
      (u) =>
        u.student_id === s.S1.student &&
        u.zadatak_id === s.zadaci.propustenBezKasne &&
        u.vrsta === "nepredano",
    );

    expect(upozorenjeZadatka).toBeDefined();

    expect(upozorenjeZadatka?.zadatak_naslov).toBe(
      zadatak.naslov,
    );

    expect(upozorenjeZadatka?.prag).toBeNull();

    expect(
      upozorenjeZadatka?.vrijednost,
    ).not.toBeNull();

    // --------------------------------------------------
    // 5. ASISTENTE A: SOLAMENTE V1
    // --------------------------------------------------

    const asistentA = await o.kao(
      s.A.korisnik,
      (tx) => upozorenjaKolegija(tx, s.K1),
    );

    expect(asistentA.length).toBeGreaterThan(0);

    expect(
      new Set(asistentA.map((u) => u.student_id)),
    ).toEqual(
      new Set([s.S1.student]),
    );

    expect(
      asistentA.some(
        (u) => u.student_id === s.S2.student,
      ),
    ).toBe(false);

    // --------------------------------------------------
    // 6. ASISTENTE B: SOLAMENTE V2
    // --------------------------------------------------

    const asistentB = await o.kao(
      s.B.korisnik,
      (tx) => upozorenjaKolegija(tx, s.K1),
    );

    expect(asistentB.length).toBeGreaterThan(0);

    expect(
      new Set(asistentB.map((u) => u.student_id)),
    ).toEqual(
      new Set([s.S2.student]),
    );

    expect(
      asistentB.some(
        (u) => u.student_id === s.S1.student,
      ),
    ).toBe(false);
  });
});