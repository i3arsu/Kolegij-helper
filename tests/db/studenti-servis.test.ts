
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from "vitest";

import { sql } from "kysely";

import { studentiKolegija } from "@/lib/servisi/studenti";

import {
  novoOkruzenje,
  type Okruzenje,
} from "./pomocnici";

import { postaviScenuAnalitika } from "./scena-analitika";

type ScenaAnalitika = Awaited<
  ReturnType<typeof postaviScenuAnalitika>
>;

type RedUpozorenjaTest = {
  student_id: string | null;
  vrsta: string | null;
};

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
 * Añade sesiones pasadas con ausencia registrada.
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
 * Comprueba que los puntos y las advertencias del servicio
 * coinciden con las vistas originales bajo el mismo contexto RLS.
 */
async function provjeriOpseg(korisnikId: string) {
  const rezultat = await o.kao(
    korisnikId,
    async (tx) => {
      const studenti = await studentiKolegija(
        tx,
        s.K1,
      );

      const bodovi = await tx
        .selectFrom("v_bodovi")
        .select([
          "student_id",
          "prihvaceno",
          "privremeno",
          "min_bodova",
        ])
        .where("kolegij_id", "=", s.K1)
        .execute();

      const upozorenja = await tx
        .selectFrom("v_upozorenja")
        .select([
          "student_id",
          "vrsta",
        ])
        .where("kolegij_id", "=", s.K1)
        .execute();

      return {
        studenti,
        bodovi,
        upozorenja,
      };
    },
  );

  const bodoviPoStudentu = new Map(
    rezultat.bodovi.map((b) => [
      b.student_id,
      b,
    ]),
  );

  for (const student of rezultat.studenti) {
    const bodovi = bodoviPoStudentu.get(
      student.student_id,
    );

    // Si no aparece en v_bodovi, no tiene datos analíticos.
    if (!bodovi) {
      expect(student.bodovi_prihvaceni).toBeNull();
      expect(student.bodovi_privremeni).toBeNull();
      expect(student.prag_bodova).toBeNull();
      expect(student.broj_upozorenja).toBeNull();
      expect(student.vrste_upozorenja).toBeNull();

      continue;
    }

    // Comprueba los puntos aceptados.
    expect(Number(student.bodovi_prihvaceni)).toBe(
      Number(bodovi.prihvaceno),
    );

    // Comprueba los puntos provisionales.
    expect(Number(student.bodovi_privremeni)).toBe(
      Number(bodovi.privremeno),
    );

    // Comprueba el mínimo necesario.
    expect(Number(student.prag_bodova)).toBe(
      Number(bodovi.min_bodova),
    );

    // Recupera todas las advertencias del estudiante.
    const upozorenjaStudenta: RedUpozorenjaTest[] =
      rezultat.upozorenja.filter(
        (u) => u.student_id === student.student_id,
      );

    // El contador debe incluir todas las advertencias,
    // aunque varias pertenezcan a la misma categoría.
    expect(student.broj_upozorenja).toBe(
      upozorenjaStudenta.length,
    );

    // Recupera las categorías sin duplicados.
    const vrste = upozorenjaStudenta.map(
      ({ vrsta }) => {
        if (vrsta === null) {
          throw new Error(
            "Upozorenje nema definiranu vrstu.",
          );
        }

        return vrsta;
      },
    );

    expect(
      new Set(student.vrste_upozorenja ?? []),
    ).toEqual(new Set(vrste));
  }

  return {
    studenti: rezultat.studenti,
    bodovi: rezultat.bodovi,
  };
}

describe("studentiKolegija", () => {
  it("dohvaća bodove i upozorenja unutar analitičkog opsega", async () => {
    // --------------------------------------------------
    // 1. PREPARACIÓN DE LA ESCENA
    // --------------------------------------------------

    await o.vlasnik
      .updateTable("pravila_prolaza")
      .set({
        min_dolaznost_vjezbi: 50,
        min_bodova: 50,
        planirano_bodova: 60,
      })
      .where("kolegij_id", "=", s.K1)
      .execute();

    // S1 pertenece a V1.
    await dodajIzostanke(
      s.G.V1,
      s.S1.student,
      2,
    );

    // S2 pertenece a V2.
    await dodajIzostanke(
      s.G.V2,
      s.S2.student,
      3,
    );

    // --------------------------------------------------
    // 2. PROFESOR: DATOS COMPLETOS
    // --------------------------------------------------

    const nastavnik = await provjeriOpseg(
      s.N.korisnik,
    );

    expect(
      nastavnik.bodovi.map((b) => b.student_id),
    ).toEqual(
      expect.arrayContaining([
        s.S1.student,
        s.S2.student,
      ]),
    );

    // --------------------------------------------------
    // 3. ASISTENTE A: SOLAMENTE V1
    // --------------------------------------------------

    const asistentA = await provjeriOpseg(
      s.A.korisnik,
    );

    expect(
      new Set(
        asistentA.bodovi.map((b) => b.student_id),
      ),
    ).toEqual(
      new Set([s.S1.student]),
    );

    // --------------------------------------------------
    // 4. ASISTENTE B: SOLAMENTE V2
    // --------------------------------------------------

    const asistentB = await provjeriOpseg(
      s.B.korisnik,
    );

    expect(
      new Set(
        asistentB.bodovi.map((b) => b.student_id),
      ),
    ).toEqual(
      new Set([s.S2.student]),
    );

    // --------------------------------------------------
    // 5. ESTUDIANTE RETIRADO
    // --------------------------------------------------

    const upis = await o.vlasnik
      .selectFrom("upis")
      .select("id")
      .where("kolegij_id", "=", s.K1)
      .where("student_id", "=", s.S2.student)
      .executeTakeFirstOrThrow();

    await o.vlasnik
      .updateTable("upis")
      .set({ status: "ispisan" })
      .where("id", "=", upis.id)
      .execute();

    const povuceni = await o.kao(
      s.N.korisnik,
      async (tx) => {
        const aktivni = await studentiKolegija(
          tx,
          s.K1,
        );

        const svi = await studentiKolegija(
          tx,
          s.K1,
          true,
        );

        return {
          aktivni,
          svi,
        };
      },
    );

    // El estudiante retirado no debe aparecer
    // en la consulta normal.
    expect(
      povuceni.aktivni.some(
        (student) => student.student_id === s.S2.student,
      ),
    ).toBe(false);

    // Al incluir retirados, debe aparecer en la lista,
    // pero sin datos analíticos.
    const ispisani = povuceni.svi.find(
      (student) => student.student_id === s.S2.student,
    );

    expect(ispisani).toBeDefined();
    expect(ispisani?.status).toBe("ispisan");

    expect(ispisani?.bodovi_prihvaceni).toBeNull();
    expect(ispisani?.bodovi_privremeni).toBeNull();
    expect(ispisani?.prag_bodova).toBeNull();
    expect(ispisani?.broj_upozorenja).toBeNull();
    expect(ispisani?.vrste_upozorenja).toBeNull();
  });
});