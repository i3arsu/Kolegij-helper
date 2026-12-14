
import { sql } from "kysely";

import type { Tx } from "@/lib/db/klijent";
import { upozorenjaKolegija } from "@/lib/servisi/upozorenja";
import { zadaciStudenta } from "@/lib/servisi/zadaci-studenta";

export type BodoviProfila = {
  prihvaceno: number;
  privremeno: number;
  min_bodova: number;
  planirano_bodova: number | null;
  zadovoljava: boolean | null;
  rizik: boolean | null;
};

export type RedVremenskeCrte = {
  vrijeme: Date | null;
  vrsta: string | null;
  termin_id: string | null;
  zadatak_id: string | null;
  predaja_id: string | null;
  grupa_id: string | null;
  grupa: string | null;
  tema: string | null;
  zadatak_naslov: string | null;
  status: string | null;
  broj: number | null;
  bodovi: number | null;
  kasni: boolean | null;
  datum: Date | null;
};

/**
 * Dohvaća analitičke podatke za profil jednog studenta.
 *
 * Bodovi i upozorenja nasljeđuju analitički opseg iz postojećih
 * pogleda. Kronologija se dohvaća iz v_vremenska_crta.
 *
 * Zadano prikazuje najnovijih 100 događaja.
 * Parametar sve omogućuje dohvat cijele kronologije.
 */
export async function analitikaProfilaStudenta(
  tx: Tx,
  kolegijId: string,
  studentId: string,
  sve = false,
) {
  // 1. Ukupni bodovi studenta.
  const bodoviRed = await tx
    .selectFrom("v_bodovi as b")
    .select([
      sql<number>`
        coalesce(b.prihvaceno, 0)::float8
      `.as("prihvaceno"),

      sql<number>`
        coalesce(b.privremeno, 0)::float8
      `.as("privremeno"),

      sql<number>`
        b.min_bodova::float8
      `.as("min_bodova"),

      sql<number | null>`
        b.planirano_bodova::float8
      `.as("planirano_bodova"),

      "b.zadovoljava",
      "b.rizik",
    ])
    .where("b.kolegij_id", "=", kolegijId)
    .where("b.student_id", "=", studentId)
    .executeTakeFirst();

  const bodovi: BodoviProfila | null = bodoviRed ?? null;

  // 2. Detalji zadataka.
  // Ako student nema redak u v_bodovi, ne prikazujemo
  // njegove zadatke kao dio aktivne analitike.
  const zadaci = bodovi
    ? await zadaciStudenta(tx, kolegijId, studentId)
    : [];

  // 3. Aktivna upozorenja samo za odabranog studenta.
  const upozorenja = await upozorenjaKolegija(
    tx,
    kolegijId,
    studentId,
  );

  // 4. Kronologija s nazivima grupa, tema i zadataka.
  const upitKronologije = tx
    .selectFrom("v_vremenska_crta as vc")
    .leftJoin("grupa as g", "g.id", "vc.grupa_id")
    .leftJoin("termin as t", "t.id", "vc.termin_id")
    .leftJoin("zadatak as z", "z.id", "vc.zadatak_id")
    .select([
      "vc.vrijeme",
      "vc.vrsta",
      "vc.termin_id",
      "vc.zadatak_id",
      "vc.predaja_id",
      "vc.grupa_id",
      "g.naziv as grupa",
      "t.tema",
      "z.naslov as zadatak_naslov",
      "vc.status",
      "vc.broj",

      sql<number | null>`
        vc.bodovi::float8
      `.as("bodovi"),

      "vc.kasni",
      "vc.datum",
    ])
    .where("vc.kolegij_id", "=", kolegijId)
    .where("vc.student_id", "=", studentId)
    .where("vc.vrijeme", "is not", null)
    .orderBy("vc.vrijeme", "desc")
    .orderBy("vc.vrsta", "asc")
    .orderBy("vc.termin_id", "asc")
    .orderBy("vc.predaja_id", "asc")
    .orderBy("vc.zadatak_id", "asc")
    .orderBy("vc.broj", "asc");

  const vremenskaCrta: RedVremenskeCrte[] = sve
    ? await upitKronologije.execute()
    : await upitKronologije.limit(100).execute();

  return {
    bodovi,
    zadaci,
    upozorenja,
    vremenskaCrta,
  };
}