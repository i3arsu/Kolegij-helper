-- migrate:up

-- Upozorenja se izračunavaju pri svakom čitanju.
-- Opseg analitike preuzima se iz M1.

create view public.v_upozorenja
with (security_invoker = true)
as
with konstante as (
    select
        3::integer as min_odrzanih,
        3::integer as uzastopnih,
        interval '7 days' as dorada_rok
),

-- Aktivni upisi unutar analitickog opsega.
upisi_u_opsegu as (
    select
        u.id as upis_id,
        u.kolegij_id,
        u.student_id
    from public.upis u
    where u.status = 'aktivan'
      and private.u_opsegu_analitike(
          u.kolegij_id,
          u.student_id
      )
),

-- Buduci termini svih grupa kojima ce student pripadati u vrijeme termina.
termini_buduci as (
    select
        u.kolegij_id,
        u.student_id,
        cg.tip,
        count(t.id)::integer as preostalo
    from upisi_u_opsegu u
    join public.clanstvo_grupe cg
      on cg.upis_id = u.upis_id
    join public.termin t
      on t.grupa_id = cg.grupa_id
     and cg.vrijedi @> t.pocetak
     and t.pocetak > now()
     and not t.otkazan
    group by
        u.kolegij_id,
        u.student_id,
        cg.tip
),

-- Najveci moguci postotak dolaznosti ako student
-- prisustvuje svim preostalim terminima.
dolaznost_maxima as (
    select
        d.kolegij_id,
        d.student_id,
        d.tip,
        d.prag,

        -- Izracun se ne zaokruzuje prije usporedbe s pragom.
        case coalesce(p.opravdano_se_racuna, 'izuzeto')

            when 'kao_prisutan' then
                100.0 * (
                    d.prisutan
                    + d.opravdano
                    + coalesce(tb.preostalo, 0)
                ) / nullif(
                    d.odrzano + coalesce(tb.preostalo, 0),
                    0
                )

            when 'kao_odsutan' then
                100.0 * (
                    d.prisutan
                    + coalesce(tb.preostalo, 0)
                ) / nullif(
                    d.odrzano + coalesce(tb.preostalo, 0),
                    0
                )

            else
                100.0 * (
                    d.prisutan
                    + coalesce(tb.preostalo, 0)
                ) / nullif(
                    d.odrzano
                    - d.opravdano
                    + coalesce(tb.preostalo, 0),
                    0
                )
        end as postotak_maksimalan

    from public.v_dolaznost d
    join upisi_u_opsegu u
      on u.kolegij_id = d.kolegij_id
     and u.student_id = d.student_id

    left join termini_buduci tb
      on tb.kolegij_id = d.kolegij_id
     and tb.student_id = d.student_id
     and tb.tip = d.tip

    join public.pravila_prolaza p
      on p.kolegij_id = d.kolegij_id
),

-- Dolaznost vise nije moguce podici do praga.
dolaznost_rizik as (
    select
        kolegij_id,
        student_id,
        'dolaznost_rizik'::text as vrsta,
        tip,
        null::uuid as zadatak_id,

        -- Zaokruzuje se samo vrijednost prikazana u upozorenju.
        round(postotak_maksimalan, 1) as vrijednost,

        null::timestamptz as od
    from dolaznost_maxima
    where postotak_maksimalan < prag
),

-- Trenutna dolaznost ispod praga.
dolaznost_ispod_praga as (
    select
        d.kolegij_id,
        d.student_id,
        'dolaznost_ispod_praga'::text as vrsta,
        d.tip,
        null::uuid as zadatak_id,
        d.postotak as vrijednost,
        null::timestamptz as od
    from public.v_dolaznost d
    join upisi_u_opsegu u
      on u.kolegij_id = d.kolegij_id
     and u.student_id = d.student_id
    cross join konstante k
    where d.odrzano >= k.min_odrzanih
      and d.postotak < d.prag
      and not exists (
          select 1
          from dolaznost_rizik r
          where r.kolegij_id = d.kolegij_id
            and r.student_id = d.student_id
            and r.tip = d.tip
      )
),

-- Evidentirane dolaznosti bez opravdanih izostanaka.
dolaznosti_za_niz as (
    select
        d.kolegij_id,
        d.student_id,
        d.tip,
        d.termin_id,
        d.pocetak,
        d.status

    from public.v_dolazak_studenta d
    join upisi_u_opsegu u
      on u.kolegij_id = d.kolegij_id
     and u.student_id = d.student_id
    where d.status <> 'opravdano'
),

-- Broji prekide od najnovije sjednice prema starijima.
-- Opravdani izostanci su vec iskljuceni iz prethodnog CTE-a.
niz as (
    select
        d.*,
        count(*) filter (
            where d.status <> 'odsutan'
        ) over (
            partition by
                d.kolegij_id,
                d.student_id,
                d.tip
            order by
                d.pocetak desc,
                d.termin_id desc
            rows unbounded preceding
        ) as prekida
    from dolaznosti_za_niz d
),

-- Prikazuje cijeli trenutni niz uzastopnih izostanaka.
uzastopni_izostanci as (
    select
        d.kolegij_id,
        d.student_id,
        'uzastopni_izostanci'::text as vrsta,
        d.tip,
        null::uuid as zadatak_id,
        count(*)::numeric as vrijednost,
        min(d.pocetak) as od

    from niz d
    where d.prekida = 0
    group by
        d.kolegij_id,
        d.student_id,
        d.tip
    having count(*) >= (
        select uzastopnih
        from konstante
    )
),

-- Objavljeni zadatak nije predan, a efektivni rok je prosao.
nepredano as (
    select
        vp.kolegij_id,
        vp.student_id,
        'nepredano'::text as vrsta,
        null::text as tip,
        vp.zadatak_id,

        extract(
            epoch from (now() - vp.rok)
        ) / 86400.0 as vrijednost,

        vp.rok as od

    from public.v_predaja vp
    join upisi_u_opsegu u
      on u.kolegij_id = vp.kolegij_id
     and u.student_id = vp.student_id
    where vp.status = 'nije_predano'
      and vp.rok_prosao
),

-- Dorada nije predana u zadanom roku
-- ili u roku od sedam dana ako rok nije postavljen.
dorada_bez_predaje as (
    select
        vp.kolegij_id,
        vp.student_id,
        'dorada_bez_predaje'::text as vrsta,
        null::text as tip,
        vp.zadatak_id,

        -- Vrijednost je broj dana od datuma koji pokrece upozorenje:
        -- rok_dorade ako je postavljen, inace created_at povratne informacije.
        extract(
            epoch from (
                now() - coalesce(
                    pi.rok_dorade,
                    pi.created_at
                )
            )
        ) / 86400.0 as vrijednost,

        coalesce(
            pi.rok_dorade,
            pi.created_at
        ) as od

    from public.v_predaja vp
    join upisi_u_opsegu u
      on u.kolegij_id = vp.kolegij_id
     and u.student_id = vp.student_id
    join public.povratna_informacija pi
      on pi.predaja_id = vp.predaja_id
     and pi.verzija_broj = vp.trenutna_verzija
    cross join konstante k
    where vp.status = 'vraceno_na_doradu'
      and now() > coalesce(
          pi.rok_dorade,
          pi.created_at + k.dorada_rok
      )
),

-- Prag bodova vise nije moguce dostici.
bodovi_rizik as (
    select
        b.kolegij_id,
        b.student_id,
        'bodovi_rizik'::text as vrsta,
        null::text as tip,
        null::uuid as zadatak_id,
        b.izgubljeno as vrijednost,
        null::timestamptz as od
    from public.v_bodovi b
    where b.rizik
)

-- Sve vrste upozorenja imaju jednaku strukturu.
select
    kolegij_id,
    student_id,
    vrsta,
    tip,
    zadatak_id,
    vrijednost,
    od
from dolaznost_ispod_praga

union all

select
    kolegij_id,
    student_id,
    vrsta,
    tip,
    zadatak_id,
    vrijednost,
    od
from dolaznost_rizik

union all

select
    kolegij_id,
    student_id,
    vrsta,
    tip,
    zadatak_id,
    vrijednost,
    od
from uzastopni_izostanci

union all

select
    kolegij_id,
    student_id,
    vrsta,
    tip,
    zadatak_id,
    vrijednost,
    od
from nepredano

union all

select
    kolegij_id,
    student_id,
    vrsta,
    tip,
    zadatak_id,
    vrijednost,
    od
from dorada_bez_predaje

union all

select
    kolegij_id,
    student_id,
    vrsta,
    tip,
    zadatak_id,
    vrijednost,
    od
from bodovi_rizik;


-- Aplikacijski korisnik moze samo citati upozorenja.
revoke all on public.v_upozorenja from public;

revoke all on public.v_upozorenja from app_user;

grant select
    on public.v_upozorenja
    to app_user;


-- migrate:down

drop view public.v_upozorenja;