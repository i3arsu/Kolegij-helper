
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { novoOkruzenje, sql, type Okruzenje } from "./pomocnici";
import { postaviScenuAnalitika } from "./scena-analitika";

const DAN = 24 * 60 * 60 * 1000;

type Dogadaj = {
  vrijeme: Date | null;
  status: string | null;
  broj: number | null;
  bodovi: string | number | null;
  kasni: boolean | null;
  datum: Date | null;
  grupa_id: string | null;
};

let o: Okruzenje;
let s: Awaited<ReturnType<typeof postaviScenuAnalitika>>;

beforeAll(async () => {
  o = await novoOkruzenje();
  s = await postaviScenuAnalitika(o);
});

afterAll(async () => o.zatvori());

describe("v_vremenska_crta", () => {
  it("pocetna clanstva ne stvaraju dogadaje promjene grupe ni zapise bez vremena", async () => {
    const { rows } = await o.kao(s.N.korisnik, (tx) =>
      sql<{ vrsta: string; vrijeme: Date | null }>`
        select vrsta, vrijeme
        from public.v_vremenska_crta
      `.execute(tx),
    );

    expect(
      rows.filter((r) => r.vrsta === "promjena_grupe"),
    ).toEqual([]);

    expect(
      rows.every((r) => r.vrijeme !== null),
    ).toBe(true);
  });

  it("dolazak: koristi pocetak evidentiranog termina", async () => {
    const termin = await o.vlasnik
      .selectFrom("termin")
      .select("pocetak")
      .where("id", "=", s.T.V1)
      .executeTakeFirstOrThrow();

    const { rows } = await o.kao(s.N.korisnik, (tx) =>
      sql<Dogadaj>`
        select vrijeme, status
        from public.v_vremenska_crta
        where vrsta = 'dolazak'
          and kolegij_id = ${s.K1}
          and student_id = ${s.S1.student}
          and termin_id = ${s.T.V1}
      `.execute(tx),
    );

    expect(rows).toHaveLength(1);
    expect(rows[0].vrijeme).toEqual(termin.pocetak);
    expect(rows[0].status).toBe("prisutan");
  });

  it("predaja: stvara jedan dogadaj za svaku verziju", async () => {
    // Kreiramo drugu verziju nakon povratne informacije.
    await o.kao(s.S1.korisnik, (tx) =>
      sql`
        select private.predaj_zadatak(
          ${s.zadaci.vracen}::uuid,
          ${"Ponovna predaja za test kronologije"}::text,
          null::text,
          ${JSON.stringify([])}::jsonb
        )
      `.execute(tx),
    );

    const verzije = await o.vlasnik
      .selectFrom("v_predaja_verzija")
      .select(["predano_at", "broj", "kasni"])
      .where("predaja_id", "=", s.predaje.vracena)
      .orderBy("broj")
      .execute();

    const { rows } = await o.kao(s.N.korisnik, (tx) =>
      sql<Dogadaj>`
        select vrijeme, broj, kasni
        from public.v_vremenska_crta
        where vrsta = 'predaja'
          and predaja_id = ${s.predaje.vracena}
        order by broj
      `.execute(tx),
    );

    expect(verzije).toHaveLength(2);
    expect(rows).toHaveLength(2);

    expect(
      rows.map((r) => ({
        vrijeme: r.vrijeme,
        broj: r.broj,
        kasni: r.kasni,
      })),
    ).toEqual(
      verzije.map((v) => ({
        vrijeme: v.predano_at,
        broj: v.broj,
        kasni: v.kasni,
      })),
    );
  });

  it("povratna informacija: prikazuje odluku, verziju i bodove", async () => {
    const povratna = await o.vlasnik
      .selectFrom("povratna_informacija")
      .select(["created_at", "odluka", "verzija_broj", "bodovi"])
      .where("predaja_id", "=", s.predaje.prihvacena)
      .where("verzija_broj", "=", 1)
      .executeTakeFirstOrThrow();

    const { rows } = await o.kao(s.N.korisnik, (tx) =>
      sql<Dogadaj>`
        select vrijeme, status, broj, bodovi
        from public.v_vremenska_crta
        where vrsta = 'povratna_informacija'
          and predaja_id = ${s.predaje.prihvacena}
          and broj = 1
      `.execute(tx),
    );

    expect(rows).toHaveLength(1);
    expect(rows[0].vrijeme).toEqual(povratna.created_at);
    expect(rows[0].status).toBe(povratna.odluka);
    expect(rows[0].broj).toBe(povratna.verzija_broj);
    expect(rows[0].bodovi).toEqual(povratna.bodovi);
  });

  it("produljenje: prikazuje vrijeme promjene i novi rok", async () => {
    const noviRok = new Date(Date.now() + 14 * DAN);

    const produljenje = await o.vlasnik
      .insertInto("produzenje_roka")
      .values({
        zadatak_id: s.zadaci.prihvacen,
        student_id: s.S1.student,
        novi_rok: noviRok,
        odobrio: s.N.korisnik,
      })
      .returning(["created_at", "novi_rok"])
      .executeTakeFirstOrThrow();

    const { rows } = await o.kao(s.N.korisnik, (tx) =>
      sql<Dogadaj>`
        select vrijeme, datum
        from public.v_vremenska_crta
        where vrsta = 'produljenje'
          and kolegij_id = ${s.K1}
          and student_id = ${s.S1.student}
          and zadatak_id = ${s.zadaci.prihvacen}
      `.execute(tx),
    );

    expect(rows).toHaveLength(1);
    expect(rows[0].vrijeme).toEqual(produljenje.created_at);
    expect(rows[0].datum).toEqual(produljenje.novi_rok);
  });

  it("promjena grupe: koristi donju granicu novog clanstva", async () => {
    const upis = await o.vlasnik
      .selectFrom("upis")
      .select("id")
      .where("kolegij_id", "=", s.K1)
      .where("student_id", "=", s.S1.student)
      .executeTakeFirstOrThrow();

    const datumPromjene = new Date(Date.now() - 60_000);

    const { rows: rezultat } = await sql<{ postavi_grupu: boolean }>`
      select private.postavi_grupu(
        ${upis.id}::uuid,
        ${s.G.V2}::uuid,
        ${datumPromjene}::timestamptz
      ) as postavi_grupu
    `.execute(o.vlasnik);

    expect(rezultat[0].postavi_grupu).toBe(true);

    const { rows } = await o.kao(s.N.korisnik, (tx) =>
      sql<Dogadaj>`
        select vrijeme, grupa_id
        from public.v_vremenska_crta
        where vrsta = 'promjena_grupe'
          and kolegij_id = ${s.K1}
          and student_id = ${s.S1.student}
          and grupa_id = ${s.G.V2}
      `.execute(tx),
    );

    expect(rows).toHaveLength(1);
    expect(rows[0].vrijeme).toEqual(datumPromjene);
  });

  it("student S1 vidi vlastitu kronologiju, ali ne kronologiju S2", async () => {
    const { rows: vlastiti } = await o.kao(s.S1.korisnik, (tx) =>
      sql<{ student_id: string }>`
        select student_id
        from public.v_vremenska_crta
      `.execute(tx),
    );

    const { rows: tudji } = await o.kao(s.S1.korisnik, (tx) =>
      sql<{ student_id: string }>`
        select student_id
        from public.v_vremenska_crta
        where student_id = ${s.S2.student}
      `.execute(tx),
    );

    expect(vlastiti.length).toBeGreaterThan(0);
    expect(vlastiti.every((r) => r.student_id === s.S1.student)).toBe(true);
    expect(tudji).toEqual([]);
  });
});