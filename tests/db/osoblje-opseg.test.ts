import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from "vitest";

import {
  greskaKod,
  novoOkruzenje,
  sql,
  type Okruzenje,
} from "./pomocnici";

import {
  postaviScenu,
  type Scena,
} from "./scena";

const DAN = 24 * 60 * 60 * 1000;
const TRAJANJE_TERMINA = 90 * 60 * 1000;

let o: Okruzenje;
let s: Scena;

beforeAll(async () => {
  o = await novoOkruzenje();
  s = await postaviScenu(o.vlasnik);
});

afterAll(async () => o.zatvori());


// ============================================================
// POMOĆNE FUNKCIJE
// ============================================================

async function dodajIzostanke(
  grupaId: string,
  studentId: string,
  broj: number,
  terminiIds: string[],
) {
  for (let i = 0; i < broj; i++) {
    const pocetak = new Date(
      Date.now() - (broj - i) * DAN,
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

    terminiIds.push(termin.id);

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


// ============================================================
// 1. ASISTENT A — SAMO GRUPA V1
// ============================================================

describe("asistent A (samo V1)", () => {
  it("vidi samo studente svoje grupe", async () => {
    const r = await o.kao(
      s.A.korisnik,
      (tx) =>
        tx
          .selectFrom("student")
          .select("id")
          .execute(),
    );

    expect(
      r.map((x) => x.id),
    ).toEqual([
      s.S1.student,
    ]);
  });

  it("vidi samo termine i dolaske svoje grupe", async () => {
    const r = await o.kao(
      s.A.korisnik,
      async (tx) => ({
        termini: await tx
          .selectFrom("termin")
          .select("id")
          .execute(),

        dolasci: await tx
          .selectFrom("dolazak")
          .select("termin_id")
          .execute(),
      }),
    );

    expect(
      r.termini.map((t) => t.id),
    ).toEqual([
      s.T.V1,
    ]);

    expect(
      new Set(r.dolasci.map((d) => d.termin_id)),
    ).toEqual(
      new Set([s.T.V1]),
    );
  });

  it("ne moze evidentirati dolazak na terminu tude grupe", async () => {
    const r = await o.kao(
      s.A.korisnik,
      async (tx) =>
        (
          await tx
            .updateTable("dolazak")
            .set({
              status: "prisutan",
            })
            .where("termin_id", "=", s.T.V2)
            .executeTakeFirst()
        ).numUpdatedRows,
    );

    expect(r).toBe(0n);
  });

  it("moze evidentirati dolazak u svojoj grupi", async () => {
    const r = await o.kao(
      s.A.korisnik,
      async (tx) =>
        (
          await tx
            .updateTable("dolazak")
            .set({
              status: "opravdano",
            })
            .where("termin_id", "=", s.T.V1)
            .executeTakeFirst()
        ).numUpdatedRows,
    );

    expect(r).toBe(1n);
  });

  it("ne smije mijenjati pravila, uvoziti ni resetirati lozinke", async () => {
    const pravila = await o.kao(
      s.A.korisnik,
      async (tx) =>
        (
          await tx
            .updateTable("pravila_prolaza")
            .set({
              min_dolaznost_vjezbi: 0,
            })
            .executeTakeFirst()
        ).numUpdatedRows,
    );

    expect(pravila).toBe(0n);

    expect(
      await greskaKod(
        o.kao(
          s.A.korisnik,
          (tx) =>
            sql`
              select private.uvezi_studente(
                ${s.K1},
                '[]'::jsonb,
                now(),
                null
              )
            `.execute(tx),
        ),
      ),
    ).toBe("42501");

    expect(
      await greskaKod(
        o.kao(
          s.A.korisnik,
          (tx) =>
            sql`
              select private.resetiraj_lozinku(
                ${s.S1.student},
                'x'
              )
            `.execute(tx),
        ),
      ),
    ).toBe("42501");
  });

  it("vidi gosta iz druge grupe na svom terminu, ali ga ne ukljucuje u analitiku", async () => {
    const id = await o.kao(
      s.A.korisnik,
      async (tx) => {
        const { rows } = await sql<{ id: string }>`
          select private.nadji_studenta_za_termin(
            ${s.T.V1},
            '0000000002'
          ) as id
        `.execute(tx);

        return rows[0].id;
      },
    );

    expect(id).toBe(s.S2.student);

    await o.kao(s.A.korisnik, (tx) =>
      tx
        .insertInto("dolazak")
        .values({
          termin_id: s.T.V1,
          student_id: id,
          status: "prisutan",
          gost: true,
        })
        .execute(),
    );

    // La visibilidad mediante RLS sigue incluyendo al invitado.
    const vidljivi = await o.kao(
      s.A.korisnik,
      (tx) =>
        tx
          .selectFrom("student")
          .select("id")
          .execute(),
    );

    expect(
      new Set(vidljivi.map((x) => x.id)),
    ).toEqual(
      new Set([
        s.S1.student,
        s.S2.student,
      ]),
    );

    // La matrícula sigue siendo visible mediante RLS,
    // pero el estudiante invitado no forma parte del ámbito analítico.
    const analitika = await o.kao(
      s.A.korisnik,
      async (tx) => ({
        upisi: await tx
          .selectFrom("upis")
          .select("student_id")
          .where("kolegij_id", "=", s.K1)
          .where("student_id", "=", s.S2.student)
          .execute(),

        dolazak: await tx
          .selectFrom("v_dolazak_studenta")
          .select("student_id")
          .where("kolegij_id", "=", s.K1)
          .where("student_id", "=", s.S2.student)
          .execute(),

        bodovi: await tx
          .selectFrom("v_bodovi")
          .select("student_id")
          .where("kolegij_id", "=", s.K1)
          .where("student_id", "=", s.S2.student)
          .execute(),

        prolaz: await tx
          .selectFrom("v_prolaz")
          .select("student_id")
          .where("kolegij_id", "=", s.K1)
          .where("student_id", "=", s.S2.student)
          .execute(),

        upozorenja: await tx
          .selectFrom("v_upozorenja")
          .select("student_id")
          .where("kolegij_id", "=", s.K1)
          .where("student_id", "=", s.S2.student)
          .execute(),
      }),
    );

    expect(
      analitika.upisi.map((x) => x.student_id),
    ).toEqual([
      s.S2.student,
    ]);

    expect(analitika.dolazak).toEqual([]);
    expect(analitika.bodovi).toEqual([]);
    expect(analitika.prolaz).toEqual([]);
    expect(analitika.upozorenja).toEqual([]);
  });

  it("nove analiticke poglede ogranicava na studente grupe V1", async () => {
    const r = await o.kao(
      s.A.korisnik,
      async (tx) => ({
        dolazak: await tx
          .selectFrom("v_dolazak_studenta")
          .select("student_id")
          .execute(),

        bodovi: await tx
          .selectFrom("v_bodovi")
          .select("student_id")
          .execute(),

        prolaz: await tx
          .selectFrom("v_prolaz")
          .select("student_id")
          .execute(),

        upozorenja: await tx
          .selectFrom("v_upozorenja")
          .select("student_id")
          .execute(),
      }),
    );

    const studentiV1 = new Set([
      s.S1.student,
    ]);

    expect(
      new Set(r.dolazak.map((x) => x.student_id)),
    ).toEqual(studentiV1);

    expect(
      new Set(r.bodovi.map((x) => x.student_id)),
    ).toEqual(studentiV1);

    expect(
      new Set(r.prolaz.map((x) => x.student_id)),
    ).toEqual(studentiV1);

    // Si existen advertencias, solo pueden pertenecer a estudiantes de V1.
    expect(
      r.upozorenja.every(
        (x) => x.student_id === s.S1.student,
      ),
    ).toBe(true);
  });

  it("v_upozorenja prikazuje samo upozorenja studenata vlastite grupe", async () => {
    const terminiIds: string[] = [];

    try {
      // Dejamos configurado un umbral conocido.
      await o.vlasnik
        .updateTable("pravila_prolaza")
        .set({
          min_dolaznost_vjezbi: 50,
          opravdano_se_racuna: "izuzeto",
        })
        .where("kolegij_id", "=", s.K1)
        .execute();

      // Limpiamos cualquier invitación que el test anterior
      // haya dejado en el término base V1.
      await o.vlasnik
        .deleteFrom("dolazak")
        .where("termin_id", "=", s.T.V1)
        .where("student_id", "=", s.S2.student)
        .where("gost", "=", true)
        .execute();

      // Generamos advertencias reales para ambos estudiantes.
      await dodajIzostanke(
        s.G.V1,
        s.S1.student,
        3,
        terminiIds,
      );

      await dodajIzostanke(
        s.G.V2,
        s.S2.student,
        3,
        terminiIds,
      );

      // S2 es invitado en el grupo V1 de A.
      const id = await o.kao(
        s.A.korisnik,
        async (tx) => {
          const { rows } = await sql<{ id: string }>`
            select private.nadji_studenta_za_termin(
              ${s.T.V1},
              '0000000002'
            ) as id
          `.execute(tx);

          return rows[0]?.id;
        },
      );

      expect(id).toBe(s.S2.student);

      await o.kao(s.A.korisnik, (tx) =>
        tx
          .insertInto("dolazak")
          .values({
            termin_id: s.T.V1,
            student_id: s.S2.student,
            status: "prisutan",
            gost: true,
          })
          .execute(),
      );

      // Profesor N debe poder ver las advertencias de ambos.
      const nastavnik = await o.kao(
        s.N.korisnik,
        (tx) =>
          tx
            .selectFrom("v_upozorenja")
            .select([
              "student_id",
              "vrsta",
            ])
            .where("kolegij_id", "=", s.K1)
            .execute(),
      );

      expect(
        new Set(
          nastavnik.map((x) => x.student_id),
        ),
      ).toEqual(
        new Set([
          s.S1.student,
          s.S2.student,
        ]),
      );

      // El asistente A solo puede recibir advertencias de S1.
      const upozorenjaA = await o.kao(
        s.A.korisnik,
        (tx) =>
          tx
            .selectFrom("v_upozorenja")
            .select([
              "student_id",
              "vrsta",
            ])
            .where("kolegij_id", "=", s.K1)
            .execute(),
      );

      expect(
        upozorenjaA.length,
      ).toBeGreaterThan(0);

      expect(
        new Set(
          upozorenjaA.map((x) => x.student_id),
        ),
      ).toEqual(
        new Set([s.S1.student]),
      );

      // La consulta directa por el ID de S2 tampoco revela sus advertencias.
      const upozorenjaS2 = await o.kao(
        s.A.korisnik,
        (tx) =>
          tx
            .selectFrom("v_upozorenja")
            .selectAll()
            .where("kolegij_id", "=", s.K1)
            .where("student_id", "=", s.S2.student)
            .execute(),
      );

      expect(upozorenjaS2).toEqual([]);

      // B debe poder ver las advertencias de S2, que pertenece a V2.
      const upozorenjaB = await o.kao(
        s.B.korisnik,
        (tx) =>
          tx
            .selectFrom("v_upozorenja")
            .select([
              "student_id",
              "vrsta",
            ])
            .where("kolegij_id", "=", s.K1)
            .execute(),
      );

      expect(
        upozorenjaB.length,
      ).toBeGreaterThan(0);

      expect(
        new Set(
          upozorenjaB.map((x) => x.student_id),
        ),
      ).toEqual(
        new Set([s.S2.student]),
      );
    } finally {
      // El invitado se elimina independientemente del resultado del test.
      await o.vlasnik
        .deleteFrom("dolazak")
        .where("termin_id", "=", s.T.V1)
        .where("student_id", "=", s.S2.student)
        .where("gost", "=", true)
        .execute();

      // También eliminamos los términos adicionales y sus asistencias.
      if (terminiIds.length > 0) {
        await o.vlasnik
          .deleteFrom("dolazak")
          .where("termin_id", "in", terminiIds)
          .execute();

        await o.vlasnik
          .deleteFrom("termin")
          .where("id", "in", terminiIds)
          .execute();
      }
    }
  });
});


// ============================================================
// 2. NASTAVNIK N
// ============================================================

describe("nastavnik N", () => {
  it("vidi sve studente svog kolegija, ali ne i tude", async () => {
    const r = await o.kao(
      s.N.korisnik,
      (tx) =>
        tx
          .selectFrom("student")
          .select("id")
          .execute(),
    );

    expect(
      new Set(r.map((x) => x.id)),
    ).toEqual(
      new Set([
        s.S1.student,
        s.S2.student,
      ]),
    );
  });

  it("ne vidi kolegij K2 ni njegove termine", async () => {
    const r = await o.kao(
      s.N.korisnik,
      (tx) =>
        tx
          .selectFrom("kolegij")
          .select("id")
          .execute(),
    );

    expect(
      r.map((k) => k.id),
    ).toEqual([
      s.K1,
    ]);
  });

  it("ne moze se dodati na tudu kolegij", async () => {
    expect(
      await greskaKod(
        o.kao(
          s.N.korisnik,
          (tx) =>
            tx
              .insertInto("osoblje_kolegija")
              .values({
                kolegij_id: s.K2,
                osoblje_id: s.N.osoblje,
                uloga: "nastavnik",
              })
              .execute(),
        ),
      ),
    ).toBe("42501");
  });

  it("dolazak studenta koji nije clan grupe odbija trigger", async () => {
    expect(
      await greskaKod(
        o.kao(
          s.N.korisnik,
          (tx) =>
            tx
              .insertInto("dolazak")
              .values({
                termin_id: s.T.V2,
                student_id: s.S1.student,
                status: "prisutan",
              })
              .execute(),
        ),
      ),
    ).toBe("P0001");
  });

  it("izmjena dolaska upisuje se u reviziju", async () => {
    await o.kao(
      s.N.korisnik,
      (tx) =>
        tx
          .updateTable("dolazak")
          .set({
            status: "odsutan",
          })
          .where("termin_id", "=", s.T.P1)
          .where("student_id", "=", s.S1.student)
          .execute(),
    );

    const { rows } = await sql<{
      autor: string;
      staro: { status: string };
      novo: { status: string };
    }>`
      select autor, staro, novo
      from revizija
      where tablica = 'dolazak'
        and radnja = 'update'
      order by id desc
      limit 1
    `.execute(o.vlasnik);

    expect(rows[0].autor).toBe(s.N.korisnik);
    expect(rows[0].staro.status).toBe("prisutan");
    expect(rows[0].novo.status).toBe("odsutan");
  });
});


// ============================================================
// 3. PROMJENA GRUPE I ANALITIČKI OPSEG
// ============================================================

describe("promjena grupe i analiticki opseg", () => {
  it("uklanja premjestenog studenta iz analitike starog asistenta i ukljucuje ga novom", async () => {
    const izolirano = await novoOkruzenje();

    try {
      const scena = await postaviScenu(
        izolirano.vlasnik,
      );

      const upis = await izolirano.vlasnik
        .selectFrom("upis")
        .select("id")
        .where("kolegij_id", "=", scena.K1)
        .where("student_id", "=", scena.S1.student)
        .executeTakeFirstOrThrow();

      const datumPromjene = new Date(
        Date.now() - 60_000,
      );

      const { rows } = await sql<{
        postavi_grupu: boolean;
      }>`
        select private.postavi_grupu(
          ${upis.id}::uuid,
          ${scena.G.V2}::uuid,
          ${datumPromjene}::timestamptz
        ) as postavi_grupu
      `.execute(izolirano.vlasnik);

      expect(
        rows[0].postavi_grupu,
      ).toBe(true);

      // El asistente A ya no debe incluir a S1.
      const analitikaA = await izolirano.kao(
        scena.A.korisnik,
        async (tx) => ({
          bodovi: await tx
            .selectFrom("v_bodovi")
            .select("student_id")
            .where("kolegij_id", "=", scena.K1)
            .execute(),

          prolaz: await tx
            .selectFrom("v_prolaz")
            .select("student_id")
            .where("kolegij_id", "=", scena.K1)
            .execute(),

          upozorenja: await tx
            .selectFrom("v_upozorenja")
            .select("student_id")
            .where("kolegij_id", "=", scena.K1)
            .execute(),
        }),
      );

      expect(
        analitikaA.bodovi.map((x) => x.student_id),
      ).not.toContain(scena.S1.student);

      expect(
        analitikaA.prolaz.map((x) => x.student_id),
      ).not.toContain(scena.S1.student);

      expect(
        analitikaA.upozorenja.map((x) => x.student_id),
      ).not.toContain(scena.S1.student);

      // El asistente B debe incluir a S1 en su nuevo grupo.
      const analitikaB = await izolirano.kao(
        scena.B.korisnik,
        async (tx) => ({
          bodovi: await tx
            .selectFrom("v_bodovi")
            .select("student_id")
            .where("kolegij_id", "=", scena.K1)
            .execute(),

          prolaz: await tx
            .selectFrom("v_prolaz")
            .select("student_id")
            .where("kolegij_id", "=", scena.K1)
            .execute(),

          upozorenja: await tx
            .selectFrom("v_upozorenja")
            .select("student_id")
            .where("kolegij_id", "=", scena.K1)
            .execute(),
        }),
      );

      expect(
        analitikaB.bodovi.map((x) => x.student_id),
      ).toContain(scena.S1.student);

      expect(
        analitikaB.prolaz.map((x) => x.student_id),
      ).toContain(scena.S1.student);

      // La vista de advertencias debe respetar el nuevo ámbito.
      // No exigimos una advertencia concreta porque la escena de traslado
      // no crea ausencias adicionales.
      expect(
        analitikaB.upozorenja.every(
          (x) => x.student_id === scena.S1.student,
        ),
      ).toBe(true);
    } finally {
      await izolirano.zatvori();
    }
  });
});