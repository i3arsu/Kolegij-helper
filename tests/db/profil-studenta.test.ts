
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from "vitest";

import { sql } from "kysely";

import { analitikaProfilaStudenta } from "@/lib/servisi/profil-studenta";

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
 * Añade ausencias para generar advertencias de asistencia.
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
 * Añade acontecimientos de asistencia para comprobar
 * el límite de registros de la timeline.
 */
async function dodajDogadajeKronologije(
  grupaId: string,
  studentId: string,
  broj: number,
) {
  const termini = Array.from(
    { length: broj },
    (_, index) => {
      const pocetak = new Date(
        Date.now() - (index + 10) * DAN,
      );

      return {
        kolegij_id: s.K1,
        grupa_id: grupaId,
        pocetak,
        kraj: new Date(
          pocetak.getTime() + TRAJANJE_TERMINA,
        ),
        evidencija_spremljena_at: sql<Date>`now()`,
      };
    },
  );

  const uneseniTermini = await o.vlasnik
    .insertInto("termin")
    .values(termini)
    .returning("id")
    .execute();

  await o.vlasnik
    .insertInto("dolazak")
    .values(
      uneseniTermini.map((termin) => ({
        termin_id: termin.id,
        student_id: studentId,
        status: "prisutan" as const,
      })),
    )
    .execute();
}

describe("analitikaProfilaStudenta", () => {
  it("dohvaća bodove, zadatke, upozorenja i kronologiju studenta", async () => {
    // --------------------------------------------------
    // 1. PREPARACIÓN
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

    // S1 already has one recorded presence in V1.
    // Two additional absences generate an attendance warning.
    await dodajIzostanke(
      s.G.V1,
      s.S1.student,
      2,
    );

    // --------------------------------------------------
    // 2. CONSULTA COMO PROFESOR
    // --------------------------------------------------

    const rezultat = await o.kao(
      s.N.korisnik,
      async (tx) => {
        const profil = await analitikaProfilaStudenta(
          tx,
          s.K1,
          s.S1.student,
        );

        const bodovi = await tx
          .selectFrom("v_bodovi")
          .select([
            "prihvaceno",
            "privremeno",
            "min_bodova",
            "planirano_bodova",
            "zadovoljava",
            "rizik",
          ])
          .where("kolegij_id", "=", s.K1)
          .where("student_id", "=", s.S1.student)
          .executeTakeFirstOrThrow();

        const upozorenja = await tx
          .selectFrom("v_upozorenja")
          .select("vrsta")
          .where("kolegij_id", "=", s.K1)
          .where("student_id", "=", s.S1.student)
          .execute();

        return {
          profil,
          bodovi,
          upozorenja,
        };
      },
    );

    // --------------------------------------------------
    // 3. PUNTOS
    // --------------------------------------------------

    expect(rezultat.profil.bodovi).not.toBeNull();

    expect(rezultat.profil.bodovi).toMatchObject({
      prihvaceno: Number(rezultat.bodovi.prihvaceno ?? 0),
      privremeno: Number(rezultat.bodovi.privremeno ?? 0),
      min_bodova: Number(rezultat.bodovi.min_bodova),
      planirano_bodova:
        rezultat.bodovi.planirano_bodova === null
          ? null
          : Number(rezultat.bodovi.planirano_bodova),
      zadovoljava: rezultat.bodovi.zadovoljava,
      rizik: rezultat.bodovi.rizik,
    });

    // --------------------------------------------------
    // 4. TAREAS
    // --------------------------------------------------

    expect(rezultat.profil.zadaci.length).toBeGreaterThan(0);

    expect(
      rezultat.profil.zadaci.some(
        (zadanie) =>
          zadanie.id === s.zadaci.propustenBezKasne,
      ),
    ).toBe(true);

    // --------------------------------------------------
    // 5. ADVERTENCIAS
    // --------------------------------------------------

    expect(
      rezultat.profil.upozorenja.length,
    ).toBe(rezultat.upozorenja.length);

    expect(
      rezultat.profil.upozorenja.length,
    ).toBeGreaterThan(0);

    // --------------------------------------------------
    // 6. TIMELINE
    // --------------------------------------------------

    expect(
      rezultat.profil.vremenskaCrta.length,
    ).toBeGreaterThan(0);

    expect(
      rezultat.profil.vremenskaCrta.every(
        (dogadaj) => dogadaj.vrijeme !== null,
      ),
    ).toBe(true);

    expect(
      rezultat.profil.vremenskaCrta.every(
        (dogadaj) => !("komentar" in dogadaj),
      ),
    ).toBe(true);

    for (
      let i = 1;
      i < rezultat.profil.vremenskaCrta.length;
      i++
    ) {
      const prethodni =
        rezultat.profil.vremenskaCrta[i - 1].vrijeme;

      const trenutni =
        rezultat.profil.vremenskaCrta[i].vrijeme;

      expect(
        prethodni!.getTime(),
      ).toBeGreaterThanOrEqual(
        trenutni!.getTime(),
      );
    }
  });

  it("poštuje analitički opseg asistenata", async () => {
    // --------------------------------------------------
    // 1. ASISTENTE A: V1
    // --------------------------------------------------

    const asistentA = await o.kao(
      s.A.korisnik,
      async (tx) => {
        const vlastiti = await analitikaProfilaStudenta(
          tx,
          s.K1,
          s.S1.student,
        );

        const tudji = await analitikaProfilaStudenta(
          tx,
          s.K1,
          s.S2.student,
        );

        return {
          vlastiti,
          tudji,
        };
      },
    );

    expect(asistentA.vlastiti.bodovi).not.toBeNull();
    expect(asistentA.vlastiti.zadaci.length).toBeGreaterThan(0);

    expect(asistentA.tudji.bodovi).toBeNull();
    expect(asistentA.tudji.zadaci).toEqual([]);
    expect(asistentA.tudji.upozorenja).toEqual([]);
    expect(asistentA.tudji.vremenskaCrta).toEqual([]);

    // --------------------------------------------------
    // 2. ASISTENTE B: V2
    // --------------------------------------------------

    const asistentB = await o.kao(
      s.B.korisnik,
      (tx) =>
        analitikaProfilaStudenta(
          tx,
          s.K1,
          s.S2.student,
        ),
    );

    expect(asistentB.bodovi).not.toBeNull();
    expect(asistentB.zadaci).toEqual([]);
  });

  it("prikazuje posljednjih 100 događaja ili cijelu kronologiju", async () => {
    // --------------------------------------------------
    // 1. CREAR MÁS DE 100 ACONTECIMIENTOS
    // --------------------------------------------------

    await dodajDogadajeKronologije(
      s.G.V1,
      s.S1.student,
      105,
    );

    // --------------------------------------------------
    // 2. CONSULTAR EL PERFIL
    // --------------------------------------------------

    const rezultat = await o.kao(
      s.N.korisnik,
      async (tx) => {
        const ograniceno = await analitikaProfilaStudenta(
          tx,
          s.K1,
          s.S1.student,
        );

        const potpuno = await analitikaProfilaStudenta(
          tx,
          s.K1,
          s.S1.student,
          true,
        );

        return {
          ograniceno,
          potpuno,
        };
      },
    );

    // --------------------------------------------------
    // 3. COMPROBAR EL LÍMITE
    // --------------------------------------------------

    expect(
      rezultat.ograniceno.vremenskaCrta,
    ).toHaveLength(100);

    expect(
      rezultat.potpuno.vremenskaCrta.length,
    ).toBeGreaterThan(100);

    // La consulta limitada debe devolver los mismos
    // primeros 100 acontecimientos que el historial completo.
    expect(
      rezultat.ograniceno.vremenskaCrta,
    ).toEqual(
      rezultat.potpuno.vremenskaCrta.slice(0, 100),
    );
  });
});