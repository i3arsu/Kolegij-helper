import { sql } from "kysely";
import type { Tx } from "@/lib/db/klijent";

export interface ZadatakIzvoza {
  id: string;
  naslov: string;
}

export interface StudentSazetkaIzvoza {
  student_id: string;
  jmbag: string;
  prezime: string;
  ime: string;
  grupa_predavanje: string | null;
  grupa_vjezbe: string | null;
  dolaznost_p: number | null;
  dolaznost_v: number | null;
  bodovi_po_zadatku: Record<string, number>;
  ukupno_bodova: number;
  zadovoljava: boolean | null;
}

export interface SazetakIzvoza {
  zadaci: ZadatakIzvoza[];
  studenti: StudentSazetkaIzvoza[];
}

export interface TerminIzvoza {
  id: string;
  pocetak: Date;
  grupa: string;
}

export interface StudentDolaznostiIzvoza {
  student_id: string;
  jmbag: string;
  prezime: string;
  ime: string;
  dolaznosti: Record<string, string>;
}

export interface DolaznostiIzvoza {
  termini: TerminIzvoza[];
  studenti: StudentDolaznostiIzvoza[];
}

/**
 * Dohvaća sažetak bodova i dolaznosti za aktivne, vidljive studente kolegija.
 * Cijeli izvoz dohvaća se jednim SQL upitom.
 */
export async function izvozSazetka(
  tx: Tx,
  kolegijId: string,
): Promise<SazetakIzvoza> {
  const { rows } = await sql<{
    student_id: string | null;
    jmbag: string | null;
    prezime: string | null;
    ime: string | null;
    grupa_predavanje: string | null;
    grupa_vjezbe: string | null;
    dolaznost_p: number | null;
    dolaznost_v: number | null;
    ukupno_bodova: number | null;
    zadovoljava: boolean | null;
    zadatak_id: string | null;
    zadatak_naslov: string | null;
    bodovi: number | null;
  }>`
    with studenti as (
      select
        s.id as student_id,
        s.jmbag,
        s.prezime,
        s.ime,
        max(g.naziv) filter (where cg.tip = 'predavanje') as grupa_predavanje,
        max(g.naziv) filter (where cg.tip = 'vjezbe') as grupa_vjezbe,
        vp.dolaznost_p::float8 as dolaznost_p,
        vp.dolaznost_v::float8 as dolaznost_v,
        coalesce(vb.prihvaceno, 0)::float8 as ukupno_bodova,
        vp.zadovoljava
      from v_bodovi vb
      inner join student s
        on s.id = vb.student_id
      left join v_prolaz vp
        on vp.kolegij_id = vb.kolegij_id
        and vp.student_id = vb.student_id
      left join upis u
        on u.kolegij_id = vb.kolegij_id
        and u.student_id = vb.student_id
        and u.status = 'aktivan'
      left join clanstvo_grupe cg
        on cg.upis_id = u.id
        and cg.vrijedi @> now()
      left join grupa g
        on g.id = cg.grupa_id
      where vb.kolegij_id = ${kolegijId}
        and vb.student_id is not null
      group by
        s.id,
        s.jmbag,
        s.prezime,
        s.ime,
        vb.prihvaceno,
        vp.dolaznost_p,
        vp.dolaznost_v,
        vp.zadovoljava
    ),
    zadaci as (
      select
        z.id,
        z.naslov,
        z.objavljen_at
      from zadatak z
      where z.kolegij_id = ${kolegijId}
        and z.objavljen_at is not null
    ),
    prihvaceni_bodovi as (
      select
        p.student_id,
        p.zadatak_id,
        p.bodovi::float8 as bodovi
      from v_predaja p
      where p.kolegij_id = ${kolegijId}
        and p.status = 'prihvaceno'
        and p.bodovi is not null
    )
    select
      s.student_id,
      s.jmbag,
      s.prezime,
      s.ime,
      s.grupa_predavanje,
      s.grupa_vjezbe,
      s.dolaznost_p,
      s.dolaznost_v,
      s.ukupno_bodova,
      s.zadovoljava,
      z.id as zadatak_id,
      z.naslov as zadatak_naslov,
      pb.bodovi
    from studenti s
    full join zadaci z on true
    left join prihvaceni_bodovi pb
      on pb.student_id = s.student_id
      and pb.zadatak_id = z.id
    order by
      s.prezime collate "hr-HR-x-icu" nulls last,
      s.ime collate "hr-HR-x-icu" nulls last,
      s.jmbag nulls last,
      z.objavljen_at nulls last,
      z.id nulls last
  `.execute(tx);

  const zadaci = new Map<string, ZadatakIzvoza>();
  const studenti = new Map<string, StudentSazetkaIzvoza>();

  for (const red of rows) {
    if (red.zadatak_id !== null && red.zadatak_naslov !== null) {
      if (!zadaci.has(red.zadatak_id)) {
        zadaci.set(red.zadatak_id, {
          id: red.zadatak_id,
          naslov: red.zadatak_naslov,
        });
      }
    }

    if (
      red.student_id === null ||
      red.jmbag === null ||
      red.prezime === null ||
      red.ime === null
    ) {
      continue;
    }

    let student = studenti.get(red.student_id);

    if (!student) {
      student = {
        student_id: red.student_id,
        jmbag: red.jmbag,
        prezime: red.prezime,
        ime: red.ime,
        grupa_predavanje: red.grupa_predavanje,
        grupa_vjezbe: red.grupa_vjezbe,
        dolaznost_p: red.dolaznost_p,
        dolaznost_v: red.dolaznost_v,
        bodovi_po_zadatku: {},
        ukupno_bodova: red.ukupno_bodova ?? 0,
        zadovoljava: red.zadovoljava,
      };

      studenti.set(red.student_id, student);
    }

    if (red.zadatak_id !== null && red.bodovi !== null) {
      student.bodovi_po_zadatku[red.zadatak_id] = red.bodovi;
    }
  }

  return {
    zadaci: [...zadaci.values()],
    studenti: [...studenti.values()],
  };
}

/**
 * Dohvaća matricu dolaznosti za evidentirane termine.
 * Nedostajući zapis za studenta i termin ostaje prazna ćelija u izvozu.
 * Cijela matrica dohvaća se jednim SQL upitom.
 */
export async function izvozDolaznosti(
  tx: Tx,
  kolegijId: string,
): Promise<DolaznostiIzvoza> {
  const { rows } = await sql<{
    student_id: string | null;
    jmbag: string | null;
    prezime: string | null;
    ime: string | null;
    termin_id: string | null;
    pocetak: Date | null;
    grupa: string | null;
    status: string | null;
  }>`
    with studenti as (
      select
        s.id as student_id,
        s.jmbag,
        s.prezime,
        s.ime
      from v_bodovi vb
      inner join student s
        on s.id = vb.student_id
      where vb.kolegij_id = ${kolegijId}
        and vb.student_id is not null
    ),
    termini as (
      select distinct
        vd.termin_id,
        vd.pocetak,
        g.naziv as grupa
      from v_dolazak_studenta vd
      inner join grupa g
        on g.id = vd.grupa_id
      where vd.kolegij_id = ${kolegijId}
        and vd.termin_id is not null
        and vd.pocetak is not null
    )
    select
      s.student_id,
      s.jmbag,
      s.prezime,
      s.ime,
      t.termin_id,
      t.pocetak,
      t.grupa,
      vd.status
    from studenti s
    full join termini t on true
    left join v_dolazak_studenta vd
      on vd.kolegij_id = ${kolegijId}
      and vd.student_id = s.student_id
      and vd.termin_id = t.termin_id
    order by
      s.prezime collate "hr-HR-x-icu" nulls last,
      s.ime collate "hr-HR-x-icu" nulls last,
      s.jmbag nulls last,
      t.pocetak nulls last,
      t.grupa collate "hr-HR-x-icu" nulls last,
      t.termin_id nulls last
  `.execute(tx);

  const termini = new Map<string, TerminIzvoza>();
  const studenti = new Map<string, StudentDolaznostiIzvoza>();

  for (const red of rows) {
    if (
      red.termin_id !== null &&
      red.pocetak !== null &&
      red.grupa !== null &&
      !termini.has(red.termin_id)
    ) {
      termini.set(red.termin_id, {
        id: red.termin_id,
        pocetak: red.pocetak,
        grupa: red.grupa,
      });
    }

    if (
      red.student_id === null ||
      red.jmbag === null ||
      red.prezime === null ||
      red.ime === null
    ) {
      continue;
    }

    let student = studenti.get(red.student_id);

    if (!student) {
      student = {
        student_id: red.student_id,
        jmbag: red.jmbag,
        prezime: red.prezime,
        ime: red.ime,
        dolaznosti: {},
      };

      studenti.set(red.student_id, student);
    }

    if (
      red.termin_id !== null &&
      red.status !== null
    ) {
      student.dolaznosti[red.termin_id] = red.status;
    }
  }

  return {
    termini: [...termini.values()],
    studenti: [...studenti.values()],
  };
}