
-- migrate:up

-- Una fila por cada dogadaj u kronologiji studenta.
-- RLS i analiticki opseg primjenjuju se na pozivatelja.
create view public.v_vremenska_crta
with (security_invoker = true)
as
with dogadaji as (

    -- Dolazak: jedan dogadaj po evidentiranom terminu.
    -- v_dolazak_studenta prikazuje dolaske samo za aktivne upise.
    select
        d.kolegij_id,
        d.student_id,
        d.pocetak as vrijeme,
        'dolazak'::text as vrsta,
        d.termin_id,
        null::uuid as zadatak_id,
        null::uuid as predaja_id,
        d.grupa_id,
        d.status::text as status,
        null::integer as broj,
        null::numeric as bodovi,
        null::boolean as kasni,
        null::timestamptz as datum
    from public.v_dolazak_studenta d

    union all

    -- Predaja: jedan dogadaj po verziji predaje.
    select
        z.kolegij_id,
        v.student_id,
        v.predano_at as vrijeme,
        'predaja'::text as vrsta,
        null::uuid as termin_id,
        v.zadatak_id,
        v.predaja_id,
        null::uuid as grupa_id,
        null::text as status,
        v.broj::integer as broj,
        null::numeric as bodovi,
        v.kasni::boolean as kasni,
        null::timestamptz as datum
    from public.v_predaja_verzija v
    join public.zadatak z
      on z.id = v.zadatak_id

    union all

    -- Povratna informacija: odluka i bodovi, bez komentara.
    select
        z.kolegij_id,
        p.student_id,
        pi.created_at as vrijeme,
        'povratna_informacija'::text as vrsta,
        null::uuid as termin_id,
        p.zadatak_id,
        pi.predaja_id,
        null::uuid as grupa_id,
        pi.odluka::text as status,
        pi.verzija_broj::integer as broj,
        pi.bodovi::numeric as bodovi,
        null::boolean as kasni,
        null::timestamptz as datum
    from public.povratna_informacija pi
    join public.predaja p
      on p.id = pi.predaja_id
    join public.zadatak z
      on z.id = p.zadatak_id

    union all

    -- Produljenje roka: vrijeme promjene i novi rok.
    select
        z.kolegij_id,
        pr.student_id,
        pr.created_at as vrijeme,
        'produljenje'::text as vrsta,
        null::uuid as termin_id,
        pr.zadatak_id,
        null::uuid as predaja_id,
        null::uuid as grupa_id,
        null::text as status,
        null::integer as broj,
        null::numeric as bodovi,
        null::boolean as kasni,
        pr.novi_rok as datum
    from public.produzenje_roka pr
    join public.zadatak z
      on z.id = pr.zadatak_id

    union all

    -- Promjena grupe: pocetak razdoblja clanstva.
    select
        u.kolegij_id,
        u.student_id,
        lower(cg.vrijedi) as vrijeme,
        'promjena_grupe'::text as vrsta,
        null::uuid as termin_id,
        null::uuid as zadatak_id,
        null::uuid as predaja_id,
        cg.grupa_id,
        null::text as status,
        null::integer as broj,
        null::numeric as bodovi,
        null::boolean as kasni,
        null::timestamptz as datum
    from public.clanstvo_grupe cg
    join public.upis u
      on u.id = cg.upis_id
    where not lower_inf(cg.vrijedi)
)

select
    d.kolegij_id,
    d.student_id,
    d.vrijeme,
    d.vrsta,
    d.termin_id,
    d.zadatak_id,
    d.predaja_id,
    d.grupa_id,
    d.status,
    d.broj,
    d.bodovi,
    d.kasni,
    d.datum
from dogadaji d
where private.u_opsegu_analitike(
    d.kolegij_id,
    d.student_id
);


-- Aplikacijski korisnik moze samo citati kronologiju.
revoke all on public.v_vremenska_crta
    from public;

revoke all on public.v_vremenska_crta
    from app_user;

grant select
    on public.v_vremenska_crta
    to app_user;


-- migrate:down

drop view public.v_vremenska_crta;