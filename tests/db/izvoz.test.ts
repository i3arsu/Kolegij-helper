import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { izvozDolaznosti, izvozSazetka } from "@/lib/servisi/izvoz";
import { novoOkruzenje, type Okruzenje } from "./pomocnici";
import { postaviScenuAnalitika } from "./scena-analitika";

const DAN = 24 * 60 * 60 * 1000;

type ScenaAnalitika = Awaited<ReturnType<typeof postaviScenuAnalitika>>;

let o: Okruzenje;
let s: ScenaAnalitika;
let nacrtId: string;

beforeAll(async () => {
  o = await novoOkruzenje();
  s = await postaviScenuAnalitika(o);

  // Nacrt se ne smije pojaviti u izvozu objavljenih zadataka.
  const nacrt = await o.vlasnik
    .insertInto("zadatak")
    .values({
      kolegij_id: s.K1,
      naslov: "Nacrt zadatka",
      opis: "",
      rok: new Date(Date.now() + 7 * DAN),
      max_bodova: 10,
      nacini_predaje: ["tekst"],
      dopusti_kasnu_predaju: false,
      za_cijeli_kolegij: false,
      objavljen_at: null,
      created_by: s.N.korisnik,
    })
    .returning("id")
    .executeTakeFirstOrThrow();

  nacrtId = nacrt.id;

  await o.vlasnik
    .insertInto("zadatak_grupa")
    .values({
      zadatak_id: nacrtId,
      grupa_id: s.G.V1,
    })
    .execute();
});

afterAll(async () => o.zatvori());

function obavezniRed<T>(red: T | undefined, opis: string): T {
  if (!red) {
    throw new Error(`Nedostaje red: ${opis}`);
  }

  return red;
}

describe("izvozSazetka", () => {
  it("vraća aktivne studente unutar opsega analitike", async () => {
    const rezultat = await o.kao(s.N.korisnik, (tx) =>
      izvozSazetka(tx, s.K1),
    );

    expect(
      rezultat.studenti.map((student) => student.student_id),
    ).toEqual([s.S1.student, s.S2.student]);

    expect(
      rezultat.studenti.some((student) => student.student_id === s.S3.student),
    ).toBe(false);
  });

  it("prikazuje trenutačne grupe studenata", async () => {
    const rezultat = await o.kao(s.N.korisnik, (tx) =>
      izvozSazetka(tx, s.K1),
    );

    const student1 = obavezniRed(
      rezultat.studenti.find((student) => student.student_id === s.S1.student),
      "S1",
    );

    const student2 = obavezniRed(
      rezultat.studenti.find((student) => student.student_id === s.S2.student),
      "S2",
    );

    expect(student1.grupa_predavanje).toBe("P1");
    expect(student1.grupa_vjezbe).toBe("V1");

    expect(student2.grupa_predavanje).toBe("P1");
    expect(student2.grupa_vjezbe).toBe("V2");
  });

  it("uključuje objavljene zadatke, ali isključuje nacrte", async () => {
    const rezultat = await o.kao(s.N.korisnik, (tx) =>
      izvozSazetka(tx, s.K1),
    );

    const zadaci = rezultat.zadaci.map((zadatak) => zadatak.id);

    expect(new Set(zadaci)).toEqual(
      new Set(Object.values(s.zadaci)),
    );

    expect(zadaci).not.toContain(nacrtId);
  });

  it("uključuje samo bodove prihvaćenih predaja", async () => {
    const rezultat = await o.kao(s.N.korisnik, (tx) =>
      izvozSazetka(tx, s.K1),
    );

    const student1 = obavezniRed(
      rezultat.studenti.find((student) => student.student_id === s.S1.student),
      "S1",
    );

    const student2 = obavezniRed(
      rezultat.studenti.find((student) => student.student_id === s.S2.student),
      "S2",
    );

    expect(student1.ukupno_bodova).toBe(7);
    expect(student1.bodovi_po_zadatku[s.zadaci.prihvacen]).toBe(7);

    // Bodovi vraćene predaje ostaju privremeni.
    expect(student1.bodovi_po_zadatku[s.zadaci.vracen]).toBeUndefined();

    // Ponovno otvorena predaja više nije prihvaćena.
    expect(student1.bodovi_po_zadatku[s.zadaci.ponovnoOtvoren])
      .toBeUndefined();

    // S2 nema dodijeljenih zadataka, ali mora ostati u sažetku.
    expect(student2.ukupno_bodova).toBe(0);
    expect(student2.bodovi_po_zadatku).toEqual({});
  });

  it("asistent A dobiva samo studente svoje grupe V1", async () => {
    const rezultat = await o.kao(s.A.korisnik, (tx) =>
      izvozSazetka(tx, s.K1),
    );

    expect(
      rezultat.studenti.map((student) => student.student_id),
    ).toEqual([s.S1.student]);

    expect(
      rezultat.studenti.some((student) => student.student_id === s.S2.student),
    ).toBe(false);
  });

  it("asistent B dobiva samo studente svoje grupe V2", async () => {
    const rezultat = await o.kao(s.B.korisnik, (tx) =>
      izvozSazetka(tx, s.K1),
    );

    expect(
      rezultat.studenti.map((student) => student.student_id),
    ).toEqual([s.S2.student]);

    expect(
      rezultat.studenti.some((student) => student.student_id === s.S1.student),
    ).toBe(false);
  });
});

describe("izvozDolaznosti", () => {
  it("vraća održane termine i njihove evidentirane statuse", async () => {
    const rezultat = await o.kao(s.N.korisnik, (tx) =>
      izvozDolaznosti(tx, s.K1),
    );

    expect(new Set(rezultat.termini.map((termin) => termin.id))).toEqual(
      new Set([s.T.P1, s.T.V1, s.T.V2]),
    );

    const student1 = obavezniRed(
      rezultat.studenti.find((student) => student.student_id === s.S1.student),
      "S1",
    );

    const student2 = obavezniRed(
      rezultat.studenti.find((student) => student.student_id === s.S2.student),
      "S2",
    );

    expect(student1.dolaznosti[s.T.P1]).toBe("prisutan");
    expect(student1.dolaznosti[s.T.V1]).toBe("prisutan");

    expect(student2.dolaznosti[s.T.P1]).toBe("odsutan");
    expect(student2.dolaznosti[s.T.V2]).toBe("opravdano");
  });

  it("ostavlja prazne kombinacije student-termin kada student nije bio član grupe", async () => {
    const rezultat = await o.kao(s.N.korisnik, (tx) =>
      izvozDolaznosti(tx, s.K1),
    );

    const student1 = obavezniRed(
      rezultat.studenti.find((student) => student.student_id === s.S1.student),
      "S1",
    );

    const student2 = obavezniRed(
      rezultat.studenti.find((student) => student.student_id === s.S2.student),
      "S2",
    );

    expect(student1.dolaznosti[s.T.V2]).toBeUndefined();
    expect(student2.dolaznosti[s.T.V1]).toBeUndefined();
  });

  it("vraća samo studente unutar opsega asistenta A", async () => {
    const rezultat = await o.kao(s.A.korisnik, (tx) =>
      izvozDolaznosti(tx, s.K1),
    );

    expect(
      rezultat.studenti.map((student) => student.student_id),
    ).toEqual([s.S1.student]);

    expect(
      rezultat.studenti.some((student) => student.student_id === s.S2.student),
    ).toBe(false);
  });

  it("vraća samo studente unutar opsega asistenta B", async () => {
    const rezultat = await o.kao(s.B.korisnik, (tx) =>
      izvozDolaznosti(tx, s.K1),
    );

    expect(
      rezultat.studenti.map((student) => student.student_id),
    ).toEqual([s.S2.student]);

    expect(
      rezultat.studenti.some((student) => student.student_id === s.S1.student),
    ).toBe(false);
  });
});