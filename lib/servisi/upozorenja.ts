
import { sql } from "kysely";

import type { Tx } from "@/lib/db/klijent";

export type VrstaUpozorenja =
  | "dolaznost_ispod_praga"
  | "dolaznost_rizik"
  | "uzastopni_izostanci"
  | "nepredano"
  | "dorada_bez_predaje"
  | "bodovi_rizik";

export type RedUpozorenja = {
  student_id: string;
  jmbag: string;
  ime: string;
  prezime: string;
  grupa_p_id: string | null;
  grupa_p: string | null;
  grupa_v_id: string | null;
  grupa_v: string | null;
  vrsta: VrstaUpozorenja;
  tip: "predavanje" | "vjezbe" | null;
  zadatak_id: string | null;
  zadatak_naslov: string | null;
  vrijednost: number | null;
  prag: number | null;
  od: Date | null;
};

/**
 * Dohvaća aktivna upozorenja kolegija s podacima potrebnima za prikaz.
 *
 * Opseg vidljivosti nasljeđuje se iz v_upozorenja i RLS pravila.
 * Asistenti tako dobivaju samo upozorenja studenata svojih grupa.
 *
 * Ako je studentId zadan, dohvaćaju se samo upozorenja tog studenta.
 */
export async function upozorenjaKolegija(
  tx: Tx,
  kolegijId: string,
  studentId?: string,
): Promise<RedUpozorenja[]> {
  const { rows } = await sql<RedUpozorenja>`
    select
      vu.student_id,
      s.jmbag,
      s.ime,
      s.prezime,

      -- Trenutna grupa predavanja.
      (
        select g.id
        from clanstvo_grupe cg
        join grupa g on g.id = cg.grupa_id
        where cg.upis_id = u.id
          and cg.tip = 'predavanje'
          and upper_inf(cg.vrijedi)
      ) as grupa_p_id,

      (
        select g.naziv
        from clanstvo_grupe cg
        join grupa g on g.id = cg.grupa_id
        where cg.upis_id = u.id
          and cg.tip = 'predavanje'
          and upper_inf(cg.vrijedi)
      ) as grupa_p,

      -- Trenutna grupa vježbi.
      (
        select g.id
        from clanstvo_grupe cg
        join grupa g on g.id = cg.grupa_id
        where cg.upis_id = u.id
          and cg.tip = 'vjezbe'
          and upper_inf(cg.vrijedi)
      ) as grupa_v_id,

      (
        select g.naziv
        from clanstvo_grupe cg
        join grupa g on g.id = cg.grupa_id
        where cg.upis_id = u.id
          and cg.tip = 'vjezbe'
          and upper_inf(cg.vrijedi)
      ) as grupa_v,

      vu.vrsta,
      vu.tip,
      vu.zadatak_id,
      z.naslov as zadatak_naslov,

      vu.vrijednost::float8 as vrijednost,

      -- Prag je potreban samo za upozorenja o dolaznosti.
      case vu.tip
        when 'predavanje'
          then pp.min_dolaznost_predavanja::float8
        when 'vjezbe'
          then pp.min_dolaznost_vjezbi::float8
        else null
      end as prag,

      vu.od

    from v_upozorenja vu

    join upis u
      on u.kolegij_id = vu.kolegij_id
     and u.student_id = vu.student_id
     and u.status = 'aktivan'

    join student s
      on s.id = vu.student_id

    left join pravila_prolaza pp
      on pp.kolegij_id = vu.kolegij_id

    left join zadatak z
      on z.id = vu.zadatak_id
     and z.kolegij_id = vu.kolegij_id

    where vu.kolegij_id = ${kolegijId}
      and (
        ${studentId ?? null}::uuid is null
        or vu.student_id = ${studentId ?? null}::uuid
      )

    order by
      vu.od desc nulls last,
      s.prezime collate "hr-HR-x-icu",
      s.ime collate "hr-HR-x-icu",
      s.jmbag
  `.execute(tx);

  return rows;
}