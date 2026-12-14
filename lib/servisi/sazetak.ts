
import { sql } from "kysely";

import type { Tx } from "@/lib/db/klijent";
import type { VrstaUpozorenja } from "@/lib/servisi/upozorenja";

type RezultatSazetka = {
  broj_studenata: number;
  prosjek_p: number | null;
  prosjek_v: number | null;
  ispod_p: number;
  ispod_v: number;

  upozorenja_dolaznost_ispod_praga: number;
  upozorenja_dolaznost_rizik: number;
  upozorenja_uzastopni_izostanci: number;
  upozorenja_nepredano: number;
  upozorenja_dorada_bez_predaje: number;
  upozorenja_bodovi_rizik: number;

  bodovi_ukupno: number;
  bodovi_zadovoljava: number;
  bodovi_rizik: number;
};

export type BrojUpozorenja = Record<
  VrstaUpozorenja,
  number
>;

export type SazetakBodova = {
  ukupno: number;
  zadovoljava: number;
  rizik: number;
};

export async function sazetakKolegija(
  tx: Tx,
  kolegijId: string,
) {
  const { rows } = await sql<RezultatSazetka>`
    with upozorenja as (
      select
        (count(*) filter (
          where vrsta = 'dolaznost_ispod_praga'
        ))::int as dolaznost_ispod_praga,

        (count(*) filter (
          where vrsta = 'dolaznost_rizik'
        ))::int as dolaznost_rizik,

        (count(*) filter (
          where vrsta = 'uzastopni_izostanci'
        ))::int as uzastopni_izostanci,

        (count(*) filter (
          where vrsta = 'nepredano'
        ))::int as nepredano,

        (count(*) filter (
          where vrsta = 'dorada_bez_predaje'
        ))::int as dorada_bez_predaje,

        (count(*) filter (
          where vrsta = 'bodovi_rizik'
        ))::int as bodovi_rizik

      from v_upozorenja
      where kolegij_id = ${kolegijId}
    ),

    bodovi as (
      select
        count(*)::int as ukupno,

        (count(*) filter (
          where zadovoljava is true
        ))::int as zadovoljava,

        (count(*) filter (
          where rizik is true
        ))::int as rizik

      from v_bodovi
      where kolegij_id = ${kolegijId}
    )

    select
      bodovi.ukupno as broj_studenata,

      (
        select round(avg(postotak), 1)::float8
        from v_dolaznost
        where kolegij_id = ${kolegijId}
          and tip = 'predavanje'
      ) as prosjek_p,

      (
        select round(avg(postotak), 1)::float8
        from v_dolaznost
        where kolegij_id = ${kolegijId}
          and tip = 'vjezbe'
      ) as prosjek_v,

      (
        select count(*)::int
        from v_dolaznost
        where kolegij_id = ${kolegijId}
          and tip = 'predavanje'
          and postotak < prag
      ) as ispod_p,

      (
        select count(*)::int
        from v_dolaznost
        where kolegij_id = ${kolegijId}
          and tip = 'vjezbe'
          and postotak < prag
      ) as ispod_v,

      upozorenja.dolaznost_ispod_praga
        as upozorenja_dolaznost_ispod_praga,

      upozorenja.dolaznost_rizik
        as upozorenja_dolaznost_rizik,

      upozorenja.uzastopni_izostanci
        as upozorenja_uzastopni_izostanci,

      upozorenja.nepredano
        as upozorenja_nepredano,

      upozorenja.dorada_bez_predaje
        as upozorenja_dorada_bez_predaje,

      upozorenja.bodovi_rizik
        as upozorenja_bodovi_rizik,

      bodovi.ukupno as bodovi_ukupno,
      bodovi.zadovoljava as bodovi_zadovoljava,
      bodovi.rizik as bodovi_rizik

    from upozorenja
    cross join bodovi
  `.execute(tx);

  const r = rows[0];

  const termini = (
    kada: "buduci" | "neevidentirani",
  ) =>
    tx
      .selectFrom("termin as t")
      .innerJoin("grupa as g", "g.id", "t.grupa_id")
      .select([
        "t.id",
        "t.pocetak",
        "t.tema",
        "g.naziv as grupa",
      ])
      .where("t.kolegij_id", "=", kolegijId)
      .where("t.otkazan", "=", false)
      .$if(
        kada === "buduci",
        (q) =>
          q
            .where("t.pocetak", ">=", sql<Date>`now()`)
            .orderBy("t.pocetak", "asc"),
      )
      .$if(
        kada === "neevidentirani",
        (q) =>
          q
            .where("t.pocetak", "<", sql<Date>`now()`)
            .where(
              "t.evidencija_spremljena_at",
              "is",
              null,
            )
            .orderBy("t.pocetak", "desc"),
      )
      .limit(6)
      .execute();

  const upozorenja: BrojUpozorenja = {
    dolaznost_ispod_praga:
      r.upozorenja_dolaznost_ispod_praga,
    dolaznost_rizik:
      r.upozorenja_dolaznost_rizik,
    uzastopni_izostanci:
      r.upozorenja_uzastopni_izostanci,
    nepredano:
      r.upozorenja_nepredano,
    dorada_bez_predaje:
      r.upozorenja_dorada_bez_predaje,
    bodovi_rizik:
      r.upozorenja_bodovi_rizik,
  };

  const bodovi: SazetakBodova = {
    ukupno: r.bodovi_ukupno,
    zadovoljava: r.bodovi_zadovoljava,
    rizik: r.bodovi_rizik,
  };

  return {
    broj_studenata: r.broj_studenata,
    prosjek_p: r.prosjek_p,
    prosjek_v: r.prosjek_v,
    ispod_p: r.ispod_p,
    ispod_v: r.ispod_v,
    upozorenja,
    bodovi,
    sljedeci: await termini("buduci"),
    neevidentirani: await termini("neevidentirani"),
  };
}