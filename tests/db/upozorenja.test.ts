import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

import { sql } from "kysely";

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

type StatusDolaska =
  | "prisutan"
  | "odsutan"
  | "opravdano";

type StatusUpisa = "aktivan" | "ispisan";

type Upozorenje = {
  vrsta: string | null;
  tip: string | null;
  vrijednost: string | number | null;
  od: Date | null;
};

type RezultatPredaje = {
  predaja_id: string;
  verzija: number;
};

let o: Okruzenje;
let s: ScenaAnalitika;

beforeAll(async () => {
  o = await novoOkruzenje();
  s = await postaviScenuAnalitika(o);
});

afterAll(async () => {
  await o.zatvori();
});

// ============================================================
// PONOVNO POSTAVLJANJE SCENARIJA
// ============================================================

beforeEach(async () => {
  // Svaki student iz osnovne scene vraća se na aktivan upis.
  await o.vlasnik
    .updateTable("upis")
    .set({
      status: "aktivan",
    })
    .where("kolegij_id", "=", s.K1)
    .where("student_id", "=", s.S1.student)
    .execute();

  // Uklanjamo gostujuću evidenciju koju test izolacije dodaje
  // u početni termin V1.
  await o.vlasnik
    .deleteFrom("dolazak")
    .where("termin_id", "=", s.T.V1)
    .where("student_id", "=", s.S2.student)
    .where("gost", "=", true)
    .execute();

  // Brišemo dodatne termine prethodnih testova u V1 i V2.
  // Početne termine osnovne scene čuvamo.
  const dodatniTermini = await o.vlasnik
    .selectFrom("termin")
    .select("id")
    .where("grupa_id", "in", [
      s.G.V1,
      s.G.V2,
    ])
    .where("id", "not in", [
      s.T.V1,
      s.T.V2,
    ])
    .execute();

  const ids = dodatniTermini.map(
    (termin) => termin.id,
  );

  if (ids.length > 0) {
    await o.vlasnik
      .deleteFrom("dolazak")
      .where("termin_id", "in", ids)
      .execute();

    await o.vlasnik
      .deleteFrom("termin")
      .where("id", "in", ids)
      .execute();
  }

  // Uklanjamo pojedinačno produljenje iz testa nepredanog zadatka.
  await o.vlasnik
    .deleteFrom("produzenje_roka")
    .where(
      "zadatak_id",
      "=",
      s.zadaci.propustenBezKasne,
    )
    .where("student_id", "=", s.S1.student)
    .execute();

  // Vraćamo pravila kolegija na početne vrijednosti testova.
  await o.vlasnik
    .updateTable("pravila_prolaza")
    .set({
      min_dolaznost_vjezbi: 50,
      opravdano_se_racuna: "izuzeto",
      min_bodova: 50,
      planirano_bodova: null,
    })
    .where("kolegij_id", "=", s.K1)
    .execute();

  // Vraćamo rokove postojećih revizija u budućnost.
  const rokBudući = new Date(
    Date.now() + 7 * DAN,
  );

  await postaviRokDorade(
    s.predaje.vracenaBezKasne,
    rokBudući,
  );

  await postaviRokDorade(
    s.predaje.vracenaSKasnom,
    rokBudući,
  );

  await postaviRokDorade(
    s.predaje.vracenaBezRoka,
    null,
  );

  await postaviCreatedAtDorade(
    s.predaje.vracenaBezRoka,
    new Date(),
  );
});


// ============================================================
// POMOĆNE FUNKCIJE
// ============================================================

async function postaviRokDorade(
  predajaId: string,
  rokDorade: Date | null,
) {
  const rezultat = await o.vlasnik
    .updateTable("povratna_informacija")
    .set({
      rok_dorade: rokDorade,
    })
    .where("predaja_id", "=", predajaId)
    .where("verzija_broj", "=", 1)
    .executeTakeFirst();

  if (Number(rezultat.numUpdatedRows) !== 1) {
    throw new Error(
      `Nije ažuriran rok dorade za predaju ${predajaId}.`,
    );
  }
}

async function postaviCreatedAtDorade(
  predajaId: string,
  createdAt: Date,
) {
  const rezultat = await o.vlasnik
    .updateTable("povratna_informacija")
    .set({
      created_at: createdAt,
    })
    .where("predaja_id", "=", predajaId)
    .where("verzija_broj", "=", 1)
    .executeTakeFirst();

  if (Number(rezultat.numUpdatedRows) !== 1) {
    throw new Error(
      `Nije ažuriran created_at za predaju ${predajaId}.`,
    );
  }
}

async function postaviStatusUpisaS1(
  status: StatusUpisa,
) {
  const rezultat = await o.vlasnik
    .updateTable("upis")
    .set({
      status,
    })
    .where("kolegij_id", "=", s.K1)
    .where("student_id", "=", s.S1.student)
    .executeTakeFirst();

  if (Number(rezultat.numUpdatedRows) !== 1) {
    throw new Error(
      "Nije ažuriran upis studenta S1.",
    );
  }
}


// Dodaje termin vježbi u grupu V1.
// Ako status nije zadan, termin je budući i nema spremljenu evidenciju.
async function dodajTerminV1(
  pocetak: Date,
  status?: StatusDolaska,
): Promise<string> {
  const termin = await o.vlasnik
    .insertInto("termin")
    .values({
      kolegij_id: s.K1,
      grupa_id: s.G.V1,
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

  if (status) {
    await o.vlasnik
      .insertInto("dolazak")
      .values({
        termin_id: termin.id,
        student_id: s.S1.student,
        status,
      })
      .execute();
  }

  return termin.id;
}


// Datumi se zadaju kronološki, od najstarijeg prema najnovijem.
async function dodajProsleTermine(
  statusi: StatusDolaska[],
) {
  const pocetci: Date[] = [];

  for (let i = 0; i < statusi.length; i++) {
    const pocetak = new Date(
      Date.now() - (statusi.length - i) * DAN,
    );

    await dodajTerminV1(
      pocetak,
      statusi[i],
    );

    pocetci.push(pocetak);
  }

  return pocetci;
}


// Budući termini nemaju spremljenu evidenciju dolaznosti.
async function dodajBuduceTermine(
  broj: number,
) {
  for (let i = 1; i <= broj; i++) {
    const pocetak = new Date(
      Date.now() + i * DAN,
    );

    await dodajTerminV1(pocetak);
  }
}


// Dodaje evidentirane izostanke odabranom studentu i grupi.
async function dodajIzostankeZaStudenta(
  grupaId: string,
  studentId: string,
  broj: number,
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


// Ponovno predaje zadatak kao student S1.
async function ponovnoPredajZadatak(
  zadatakId: string,
): Promise<RezultatPredaje> {
  const { rows } = await o.kao(
    s.S1.korisnik,
    (tx) =>
      sql<{ rezultat: RezultatPredaje }>`
        select private.predaj_zadatak(
          ${zadatakId}::uuid,
          ${"Ponovna predaja nakon dorade"}::text,
          null::text,
          ${JSON.stringify([])}::jsonb
        ) as rezultat
      `.execute(tx),
  );

  const rezultat = rows[0]?.rezultat;

  if (!rezultat) {
    throw new Error(
      "Ponovna predaja nije kreirana.",
    );
  }

  return rezultat;
}


// Consulta todas las advertencias de S1 en K1.
async function upozorenjaS1(): Promise<Upozorenje[]> {
  return o.kao(s.N.korisnik, (tx) =>
    tx
      .selectFrom("v_upozorenja")
      .select([
        "vrsta",
        "tip",
        "vrijednost",
        "od",
      ])
      .where("kolegij_id", "=", s.K1)
      .where("student_id", "=", s.S1.student)
      .execute(),
  );
}


// Consulta las advertencias de un curso usando la identidad indicada.
async function upozorenjaZaKolegij(
  korisnikId: string,
  kolegijId: string,
) {
  return o.kao(korisnikId, (tx) =>
    tx
      .selectFrom("v_upozorenja")
      .select([
        "student_id",
        "vrsta",
      ])
      .where("kolegij_id", "=", kolegijId)
      .execute(),
  );
}


// Busca una advertencia concreta por su tipo.
function pronadjiUpozorenje(
  upozorenja: Upozorenje[],
  vrsta: string,
) {
  return upozorenja.find(
    (u) => u.vrsta === vrsta,
  );
}


// Consulta las advertencias de S1 para una tarea concreta.
async function upozorenjaZaZadatak(
  zadatakId: string,
): Promise<Upozorenje[]> {
  return o.kao(s.N.korisnik, (tx) =>
    tx
      .selectFrom("v_upozorenja")
      .select([
        "vrsta",
        "tip",
        "vrijednost",
        "od",
      ])
      .where("kolegij_id", "=", s.K1)
      .where("student_id", "=", s.S1.student)
      .where("zadatak_id", "=", zadatakId)
      .execute(),
  );
}


// ============================================================
// 1. DOLAZNOST ISPOD PRAGA
// ============================================================

describe("dolaznost_ispod_praga", () => {
  it("prikazuje upozorenje kada je trenutna dolaznost ispod praga, ali se prag jos moze dostici", async () => {
    // Una presencia inicial y dos ausencias: 1/3 = 33,3 %.
    await dodajProsleTermine([
      "odsutan",
      "odsutan",
    ]);

    // Con dos sesiones futuras se puede llegar a 3/5 = 60 %.
    await dodajBuduceTermine(2);

    const upozorenja = await upozorenjaS1();

    const upozorenje = pronadjiUpozorenje(
      upozorenja,
      "dolaznost_ispod_praga",
    );

    expect(upozorenje).toBeDefined();
    expect(upozorenje?.tip).toBe("vjezbe");
    expect(Number(upozorenje?.vrijednost)).toBe(33.3);

    // Si todavía se puede alcanzar el umbral, no existe riesgo irreversible.
    expect(
      pronadjiUpozorenje(
        upozorenja,
        "dolaznost_rizik",
      ),
    ).toBeUndefined();
  });

  it("ne prikazuje upozorenje kada je trenutna dolaznost iznad praga", async () => {
    // Una presencia inicial más una presencia y una ausencia:
    // 2/3 = 66,7 %.
    await dodajProsleTermine([
      "prisutan",
      "odsutan",
    ]);

    const upozorenja = await upozorenjaS1();

    expect(
      pronadjiUpozorenje(
        upozorenja,
        "dolaznost_ispod_praga",
      ),
    ).toBeUndefined();

    expect(
      pronadjiUpozorenje(
        upozorenja,
        "dolaznost_rizik",
      ),
    ).toBeUndefined();
  });

  it("ne prikazuje upozorenje prije tri odrzane sjednice", async () => {
    // La escena original ya contiene una presencia en V1.
    // Añadimos una ausencia: solamente hay dos sesiones celebradas.
    await dodajProsleTermine([
      "odsutan",
    ]);

    // La asistencia actual es 1/2 = 50 %.
    // Con dos sesiones futuras podría llegar exactamente al 75 %.
    await o.vlasnik
      .updateTable("pravila_prolaza")
      .set({
        min_dolaznost_vjezbi: 75,
      })
      .where("kolegij_id", "=", s.K1)
      .execute();

    await dodajBuduceTermine(2);

    const upozorenja = await upozorenjaS1();

    expect(
      pronadjiUpozorenje(
        upozorenja,
        "dolaznost_ispod_praga",
      ),
    ).toBeUndefined();

    // Como todavía puede alcanzar el 75 %, tampoco existe riesgo irreversible.
    expect(
      pronadjiUpozorenje(
        upozorenja,
        "dolaznost_rizik",
      ),
    ).toBeUndefined();
  });
});


// ============================================================
// 2. DOLAZNOST RIZIK
// ============================================================

describe("dolaznost_rizik", () => {
  it("prikazuje rizik kada ni uz sve buduce termine student ne moze dostici prag", async () => {
    // Una presencia inicial y dos ausencias: 1/3 = 33,3 %.
    await dodajProsleTermine([
      "odsutan",
      "odsutan",
    ]);

    const upozorenja = await upozorenjaS1();

    const upozorenje = pronadjiUpozorenje(
      upozorenja,
      "dolaznost_rizik",
    );

    expect(upozorenje).toBeDefined();
    expect(upozorenje?.tip).toBe("vjezbe");
    expect(Number(upozorenje?.vrijednost)).toBe(33.3);

    // El riesgo irreversible sustituye a la advertencia ordinaria.
    expect(
      pronadjiUpozorenje(
        upozorenja,
        "dolaznost_ispod_praga",
      ),
    ).toBeUndefined();
  });

  it("ne prikazuje rizik kada se prag moze dostici buducim terminima", async () => {
    await dodajProsleTermine([
      "odsutan",
      "odsutan",
    ]);

    // La asistencia máxima posible será 3/5 = 60 %.
    await dodajBuduceTermine(2);

    const upozorenja = await upozorenjaS1();

    expect(
      pronadjiUpozorenje(
        upozorenja,
        "dolaznost_rizik",
      ),
    ).toBeUndefined();

    // La asistencia actual sigue por debajo del umbral.
    expect(
      pronadjiUpozorenje(
        upozorenja,
        "dolaznost_ispod_praga",
      ),
    ).toBeDefined();
  });

  it("uzima u obzir buduce termine nove grupe nakon planirane promjene grupe", async () => {
    // Koristimo zasebnu bazu kako promjena članstva ne bi utjecala
    // na ostale testove u zajedničkoj sceni.
    const izolirano = await novoOkruzenje();

    try {
      const scena = await postaviScenuAnalitika(izolirano);

      await izolirano.vlasnik
        .updateTable("pravila_prolaza")
        .set({
          min_dolaznost_vjezbi: 50,
          opravdano_se_racuna: "izuzeto",
        })
        .where("kolegij_id", "=", scena.K1)
        .execute();

      // Osnovna scena već ima jednu prisutnost u V1.
      // Dodajemo tri izostanka: ukupna dolaznost je 1/4 = 25 %.
      for (let i = 1; i <= 3; i++) {
        const pocetak = new Date(Date.now() - (4 - i) * DAN);
        const termin = await izolirano.vlasnik
          .insertInto("termin")
          .values({
            kolegij_id: scena.K1,
            grupa_id: scena.G.V1,
            pocetak,
            kraj: new Date(pocetak.getTime() + TRAJANJE_TERMINA),
            evidencija_spremljena_at: sql<Date>`now()`,
          })
          .returning("id")
          .executeTakeFirstOrThrow();

        await izolirano.vlasnik
          .insertInto("dolazak")
          .values({
            termin_id: termin.id,
            student_id: scena.S1.student,
            status: "odsutan",
          })
          .execute();
      }

      const upis = await izolirano.vlasnik
        .selectFrom("upis")
        .select("id")
        .where("kolegij_id", "=", scena.K1)
        .where("student_id", "=", scena.S1.student)
        .executeTakeFirstOrThrow();

      const datumPromjene = new Date(Date.now() + DAN);

      const { rows } = await sql<{ postavi_grupu: boolean }>`
        select private.postavi_grupu(
          ${upis.id}::uuid,
          ${scena.G.V2}::uuid,
          ${datumPromjene}::timestamptz
        ) as postavi_grupu
      `.execute(izolirano.vlasnik);

      expect(rows[0]?.postavi_grupu).toBe(true);

      // Četiri buduća termina održavaju se u novoj grupi nakon premještaja.
      for (let i = 1; i <= 4; i++) {
        const pocetak = new Date(datumPromjene.getTime() + i * DAN);

        await izolirano.vlasnik
          .insertInto("termin")
          .values({
            kolegij_id: scena.K1,
            grupa_id: scena.G.V2,
            pocetak,
            kraj: new Date(pocetak.getTime() + TRAJANJE_TERMINA),
            evidencija_spremljena_at: null,
          })
          .execute();
      }

      const upozorenja = await izolirano.kao(
        scena.N.korisnik,
        (tx) =>
          tx
            .selectFrom("v_upozorenja")
            .select([
              "vrsta",
              "tip",
              "vrijednost",
              "od",
            ])
            .where("kolegij_id", "=", scena.K1)
            .where("student_id", "=", scena.S1.student)
            .execute(),
      );

      // Najveći mogući rezultat je (1 + 4) / (4 + 4) = 62,5 %.
      // Prag je 50 %, pa upozorenje o nepovratnom riziku ne smije postojati.
      expect(
        pronadjiUpozorenje(upozorenja, "dolaznost_rizik"),
      ).toBeUndefined();

      // Trenutna dolaznost je i dalje ispod praga (25 %).
      expect(
        pronadjiUpozorenje(upozorenja, "dolaznost_ispod_praga"),
      ).toBeDefined();
    } finally {
      await izolirano.zatvori();
    }
  });
});


// ============================================================
// 3. UZASTOPNI IZOSTANCI
// ============================================================

describe("uzastopni_izostanci", () => {
  it("prikazuje cijeli niz od četiri uzastopna izostanka i njegov početni datum", async () => {
    const termini = await dodajProsleTermine([
      "odsutan",
      "odsutan",
      "odsutan",
      "odsutan",
    ]);

    const upozorenja = await upozorenjaS1();

    const upozorenje = pronadjiUpozorenje(
      upozorenja,
      "uzastopni_izostanci",
    );

    expect(upozorenje).toBeDefined();
    expect(upozorenje?.tip).toBe("vjezbe");
    expect(Number(upozorenje?.vrijednost)).toBe(4);
    expect(upozorenje?.od).not.toBeNull();

    if (!upozorenje?.od) {
      throw new Error(
        "Nedostaje početni datum upozorenja.",
      );
    }

    expect(new Date(upozorenje.od).getTime()).toBe(
      termini[0].getTime(),
    );
  });

  it("zanemaruje opravdani izostanak unutar niza", async () => {
    // Secuencia cronológica:
    // odsutan -> opravdano -> odsutan -> odsutan.
    //
    // La ausencia justificada no cuenta entre las tres últimas
    // sesiones contabilizadas.
    const termini = await dodajProsleTermine([
      "odsutan",
      "opravdano",
      "odsutan",
      "odsutan",
    ]);

    const upozorenja = await upozorenjaS1();

    const upozorenje = pronadjiUpozorenje(
      upozorenja,
      "uzastopni_izostanci",
    );

    expect(upozorenje).toBeDefined();
    expect(upozorenje?.tip).toBe("vjezbe");
    expect(Number(upozorenje?.vrijednost)).toBe(3);

    if (!upozorenje?.od) {
      throw new Error(
        "Nedostaje početni datum upozorenja.",
      );
    }

    // 'od' apunta a la primera ausencia contabilizada.
    expect(new Date(upozorenje.od).getTime()).toBe(
      termini[0].getTime(),
    );
  });

  it("ne prikazuje upozorenje kada je posljednji termin imao prisutnost", async () => {
    // Cronológicamente: ausencia, ausencia, presencia.
    // La presencia interrumpe la secuencia.
    await dodajProsleTermine([
      "odsutan",
      "odsutan",
      "prisutan",
    ]);

    const upozorenja = await upozorenjaS1();

    expect(
      pronadjiUpozorenje(
        upozorenja,
        "uzastopni_izostanci",
      ),
    ).toBeUndefined();
  });
});


// ============================================================
// 4. NEPREDANO
// ============================================================

describe("nepredano", () => {
  it("prikazuje upozorenje za zadatak kojem je istekao rok", async () => {
    const bezKasne = await upozorenjaZaZadatak(
      s.zadaci.propustenBezKasne,
    );

    const uzKasnu = await upozorenjaZaZadatak(
      s.zadaci.propustenSKasnom,
    );

    expect(bezKasne).toHaveLength(1);
    expect(bezKasne[0].vrsta).toBe("nepredano");
    expect(bezKasne[0].vrijednost).not.toBeNull();
    expect(Number(bezKasne[0].vrijednost)).toBeGreaterThan(0);
    expect(bezKasne[0].od).not.toBeNull();

    // La advertencia también se aplica si se permiten entregas tardías.
    expect(uzKasnu).toHaveLength(1);
    expect(uzKasnu[0].vrsta).toBe("nepredano");
  });

  it("ne prikazuje upozorenje prije isteka roka", async () => {
    const upozorenja = await upozorenjaZaZadatak(
      s.zadaci.rokOtvoren,
    );

    expect(upozorenja).toEqual([]);
  });

  it("ne prikazuje upozorenje kada student ima aktivno produljenje roka", async () => {
    // El plazo original venció hace dos días.
    // El profesor N autoriza una ampliación de cinco días.
    await o.kao(s.N.korisnik, (tx) =>
      tx
        .insertInto("produzenje_roka")
        .values({
          zadatak_id: s.zadaci.propustenBezKasne,
          student_id: s.S1.student,
          novi_rok: new Date(
            Date.now() + 5 * DAN,
          ),
          razlog: "Testno produljenje roka",
          odobrio: s.N.korisnik,
        })
        .execute(),
    );

    const upozorenja = await upozorenjaZaZadatak(
      s.zadaci.propustenBezKasne,
    );

    // v_predaja debe utilizar el plazo efectivo.
    expect(upozorenja).toEqual([]);
  });
});


// ============================================================
// 5. DORADA BEZ PREDAJE
// ============================================================

describe("dorada_bez_predaje", () => {
  it("prikazuje upozorenje nakon isteka konkretnog roka za doradu", async () => {
    // La devolución se produjo hace once días.
    const createdAt = new Date(
      Date.now() - 11 * DAN,
    );

    // El plazo de revisión era de diez días desde la devolución.
    const rok = new Date(
      createdAt.getTime() + 10 * DAN,
    );

    await postaviCreatedAtDorade(
      s.predaje.vracenaBezKasne,
      createdAt,
    );

    await postaviRokDorade(
      s.predaje.vracenaBezKasne,
      rok,
    );

    const upozorenja = await upozorenjaZaZadatak(
      s.zadaci.vracenaBezKasne,
    );

    expect(upozorenja).toHaveLength(1);
    expect(upozorenja[0].vrsta).toBe("dorada_bez_predaje");
    expect(upozorenja[0].vrijednost).not.toBeNull();
    expect(Number(upozorenja[0].vrijednost)).toBeGreaterThan(0);

    if (!upozorenja[0].od) {
      throw new Error(
        "Nedostaje datum početka upozorenja.",
      );
    }

    // 'od' representa el plazo específico, no la fecha de devolución.
    expect(new Date(upozorenja[0].od).getTime()).toBe(
      rok.getTime(),
    );
  });

  it("ne prikazuje upozorenje osam dana nakon povratne informacije ako je rok za doradu deset dana", async () => {
    // La devolución se produjo hace ocho días.
    const createdAt = new Date(
      Date.now() - 8 * DAN,
    );

    // El plazo vence diez días después de la devolución.
    // Por tanto, todavía quedan aproximadamente dos días.
    const rok = new Date(
      createdAt.getTime() + 10 * DAN,
    );

    await postaviCreatedAtDorade(
      s.predaje.vracenaBezKasne,
      createdAt,
    );

    await postaviRokDorade(
      s.predaje.vracenaBezKasne,
      rok,
    );

    const upozorenja = await upozorenjaZaZadatak(
      s.zadaci.vracenaBezKasne,
    );

    expect(upozorenja).toEqual([]);
  });

  it("koristi sedam dana kada rok dorade nije postavljen", async () => {
    // La devolución se produjo hace ocho días.
    const createdAt = new Date(
      Date.now() - 8 * DAN,
    );

    await postaviRokDorade(
      s.predaje.vracenaBezRoka,
      null,
    );

    await postaviCreatedAtDorade(
      s.predaje.vracenaBezRoka,
      createdAt,
    );

    const upozorenja = await upozorenjaZaZadatak(
      s.zadaci.vracenaBezRoka,
    );

    expect(upozorenja).toHaveLength(1);
    expect(upozorenja[0].vrsta).toBe("dorada_bez_predaje");
    expect(upozorenja[0].od).not.toBeNull();

    if (!upozorenja[0].od) {
      throw new Error(
        "Nedostaje početni datum upozorenja.",
      );
    }

    // 'od' sigue siendo created_at.
    // Los siete días solamente determinan cuándo aparece la advertencia.
    expect(new Date(upozorenja[0].od).getTime()).toBe(
      createdAt.getTime(),
    );

    expect(Number(upozorenja[0].vrijednost)).toBeGreaterThan(0);
  });

  it("ne prikazuje upozorenje sest dana nakon povratne informacije bez roka dorade", async () => {
    // La devolución se produjo hace seis días.
    // Todavía no han transcurrido los siete días de margen.
    const createdAt = new Date(
      Date.now() - 6 * DAN,
    );

    await postaviRokDorade(
      s.predaje.vracenaBezRoka,
      null,
    );

    await postaviCreatedAtDorade(
      s.predaje.vracenaBezRoka,
      createdAt,
    );

    const upozorenja = await upozorenjaZaZadatak(
      s.zadaci.vracenaBezRoka,
    );

    expect(upozorenja).toEqual([]);
  });

  it("uklanja upozorenje nakon ponovne predaje zadatka", async () => {
    // Utilizamos una tarea que permite entregas tardías.
    // Así podemos realizar la nueva entrega aunque el plazo de revisión haya vencido.
    const rok = new Date(
      Date.now() - DAN,
    );

    await postaviRokDorade(
      s.predaje.vracenaSKasnom,
      rok,
    );

    // Primero comprobamos que la advertencia existe.
    const prije = await upozorenjaZaZadatak(
      s.zadaci.vracenaSKasnom,
    );

    expect(prije).toHaveLength(1);
    expect(prije[0].vrsta).toBe("dorada_bez_predaje");

    // El estudiante presenta una nueva versión.
    const rezultat = await ponovnoPredajZadatak(
      s.zadaci.vracenaSKasnom,
    );

    expect(rezultat.verzija).toBe(2);

    // La situación ya no está en estado vraceno_na_doradu.
    const poslije = await upozorenjaZaZadatak(
      s.zadaci.vracenaSKasnom,
    );

    expect(poslije).toEqual([]);
  });
});


// ============================================================
// 6. BODOVI RIZIK
// ============================================================

describe("bodovi_rizik", () => {
  it("prikazuje upozorenje kada izgubljeni bodovi onemogucavaju dostizanje minimuma", async () => {
    await o.vlasnik
      .updateTable("pravila_prolaza")
      .set({
        min_bodova: 50,
        planirano_bodova: 60,
      })
      .where("kolegij_id", "=", s.K1)
      .execute();

    const upozorenja = await upozorenjaS1();

    const upozorenje = pronadjiUpozorenje(
      upozorenja,
      "bodovi_rizik",
    );

    expect(upozorenje).toBeDefined();
    expect(upozorenje?.tip).toBeNull();

    // 60 planiranih - 13 izgubljenih = 47.
    // 47 je manje od potrebnih 50.
    expect(Number(upozorenje?.vrijednost)).toBe(13);

    expect(upozorenje?.od).toBeNull();
  });

  it("ne prikazuje upozorenje kada izgubljeni bodovi ostavljaju tocno minimalni prag", async () => {
    await o.vlasnik
      .updateTable("pravila_prolaza")
      .set({
        min_bodova: 50,
        planirano_bodova: 63,
      })
      .where("kolegij_id", "=", s.K1)
      .execute();

    const upozorenja = await upozorenjaS1();

    expect(
      pronadjiUpozorenje(
        upozorenja,
        "bodovi_rizik",
      ),
    ).toBeUndefined();

    // 63 planiranih - 13 izgubljenih = 50.
    // Točno dostizanje minimuma nije rizik.
  });
});


// ============================================================
// 7. STUDENTI S POVUČENIM UPISOM
// ============================================================

describe("ispisani studenti", () => {
  it("ne prikazuje upozorenja studentu koji je ispisan s kolegija", async () => {
    // Primero generamos una situación que produce advertencias.
    await dodajProsleTermine([
      "odsutan",
      "odsutan",
      "odsutan",
    ]);

    const prije = await upozorenjaS1();

    expect(prije.length).toBeGreaterThan(0);

    // Retiramos la matrícula de S1.
    await postaviStatusUpisaS1("ispisan");

    // Aunque existan ausencias y otras situaciones anteriores,
    // ningún aviso debe permanecer visible para esta matrícula.
    const poslije = await upozorenjaS1();

    expect(poslije).toEqual([]);
  });
});


// ============================================================
// 8. OPSEG I IZOLACIJA V_UPOZORENJA
// ============================================================

describe("opseg i izolacija v_upozorenja", () => {
  it("nastavnik vidi sve, a asistenti samo upozorenja svojih studenata", async () => {
    // Generamos tres ausencias recientes para S1 y S2.
    await dodajIzostankeZaStudenta(
      s.G.V1,
      s.S1.student,
      3,
    );

    await dodajIzostankeZaStudenta(
      s.G.V2,
      s.S2.student,
      3,
    );

    // S2 es invitado en el grupo V1 de A.
    // La RLS permite localizarlo para registrar su asistencia.
    const { rows } = await o.kao(
      s.A.korisnik,
      async (tx) =>
        sql<{ id: string }>`
          select private.nadji_studenta_za_termin(
            ${s.T.V1},
            '0000000002'
          ) as id
        `.execute(tx),
    );

    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(s.S2.student);

    // A registra la asistencia de S2 como invitado en V1.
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

    // Profesor N ve las advertencias de ambos estudiantes.
    const nastavnik = await upozorenjaZaKolegij(
      s.N.korisnik,
      s.K1,
    );

    expect(
      new Set(
        nastavnik.map((u) => u.student_id),
      ),
    ).toEqual(
      new Set([
        s.S1.student,
        s.S2.student,
      ]),
    );

    // A solamente ve las advertencias de S1.
    const asistentA = await upozorenjaZaKolegij(
      s.A.korisnik,
      s.K1,
    );

    expect(
      new Set(
        asistentA.map((u) => u.student_id),
      ),
    ).toEqual(
      new Set([s.S1.student]),
    );

    // B solamente ve las advertencias de S2.
    const asistentB = await upozorenjaZaKolegij(
      s.B.korisnik,
      s.K1,
    );

    expect(
      new Set(
        asistentB.map((u) => u.student_id),
      ),
    ).toEqual(
      new Set([s.S2.student]),
    );

    // Un profesor de otro curso no puede consultar las advertencias de K1.
    const nastavnikK2 = await upozorenjaZaKolegij(
      s.N2.korisnik,
      s.K1,
    );

    expect(nastavnikK2).toEqual([]);
  });

  it("student vidi samo vlastita upozorenja, ne upozorenja drugih studenata", async () => {
    await dodajIzostankeZaStudenta(
      s.G.V1,
      s.S1.student,
      3,
    );

    await dodajIzostankeZaStudenta(
      s.G.V2,
      s.S2.student,
      3,
    );

    const vlastita = await upozorenjaZaKolegij(
      s.S1.korisnik,
      s.K1,
    );

    expect(vlastita.length).toBeGreaterThan(0);

    expect(
      new Set(
        vlastita.map((u) => u.student_id),
      ),
    ).toEqual(
      new Set([s.S1.student]),
    );

    // Filtrar directamente por el ID de S2 tampoco permite obtener sus datos.
    const tudja = await o.kao(
      s.S1.korisnik,
      (tx) =>
        tx
          .selectFrom("v_upozorenja")
          .selectAll()
          .where("kolegij_id", "=", s.K1)
          .where("student_id", "=", s.S2.student)
          .execute(),
    );

    expect(tudja).toEqual([]);
  });
});