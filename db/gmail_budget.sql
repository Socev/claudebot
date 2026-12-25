-- wv5161 (25-12-2026): één teller per Gmail-postvak per minuut, voor alle vragen aan het lees-luik (n8n AI - Agenda-Wachter API) en de draadscan
-- van de Mail Processor. Google laat vanaf 1-2-2027 per gebruiker 6.000 eenheden per minuut toe. Verdeling: 'luik' 3.000, waarvan 500 alleen voor
-- wat David op zijn scherm opvraagt (voorrang), en 'vast' 2.500. Wie er niet meer bij past krijgt het eerste moment waarop het wel past
-- (wacht_ms), op volgorde van binnenkomst; duurt dat langer dan de vrager wil wachten, dan ok: false en wordt er niets geboekt.
-- Alleen aantallen: geen adressen, onderwerpen of zoekvragen. Terug: drop de twee functies en de tabel (de n8n-stroom gaat dan door zonder te wachten).
create table if not exists machinekamer.gmail_budget (
  id bigint generated always as identity primary key,
  postvak text not null, deel text not null,
  gevraagd timestamptz not null, gepland timestamptz not null,
  eenheden integer not null check (eenheden > 0),
  voorrang boolean not null default false,
  wie text, weigering text
);
create index if not exists gmail_budget_zoek on machinekamer.gmail_budget (postvak, deel, gepland);

create or replace function machinekamer.gmail_budget_plan(p_postvak text, p_deel text, p_eenheden integer, p_max_wacht_ms integer, p_voorrang boolean,
  p_wie text, p_weigering text, p_pauze_ms integer, p_nu timestamptz)
 returns jsonb language plpgsql set search_path to ''
as $function$
declare
  -- 62 s in plaats van 60: de aanroep gaat iets na het geplande moment de deur uit
  w constant interval := interval '62 seconds';
  grens integer; e integer; t0 timestamptz; t timestamptz; wacht integer;
begin
  if p_deel is null or p_deel not in ('luik', 'vast') then raise exception 'onbekend deel'; end if;
  if p_postvak is null or p_postvak not in ('prive', 'doktersmaten', 'toets') then raise exception 'onbekend postvak'; end if;
  grens := case when p_deel = 'luik' and coalesce(p_voorrang, false) then 3000 else 2500 end;
  e := least(greatest(coalesce(p_eenheden, 1), 1), grens);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('gmail_budget:' || p_postvak || ':' || p_deel));
  t0 := p_nu + make_interval(secs => greatest(coalesce(p_pauze_ms, 0), 0) / 1000.0);
  if not coalesce(p_voorrang, false) then   -- op volgorde: nooit vóór wie er al stond
    t0 := greatest(t0, (select max(b.gepland) from machinekamer.gmail_budget b where b.postvak = p_postvak and b.deel = p_deel and not b.voorrang and b.gepland > p_nu));
  end if;
  with b as materialized (select x.gepland g, x.eenheden n from machinekamer.gmail_budget x where x.postvak = p_postvak and x.deel = p_deel and x.gepland > t0 - w),
       kans as (select t0 k union select b.g + w from b where b.g + w > t0)
  select k.k into t from kans k
   where not exists (select 1 from (select k.k s union all select b.g from b where b.g >= k.k and b.g < k.k + w) m
                      where (select coalesce(sum(b.n), 0) from b where b.g > m.s - w and b.g <= m.s) + e > grens)
   order by k.k limit 1;
  wacht := greatest(0, ceil(extract(epoch from (t - p_nu)) * 1000))::integer;
  if wacht > greatest(coalesce(p_max_wacht_ms, 60000), 0) then
    return jsonb_build_object('ok', false, 'wacht_ms', wacht);
  end if;
  insert into machinekamer.gmail_budget (postvak, deel, gevraagd, gepland, eenheden, voorrang, wie, weigering)
  values (p_postvak, p_deel, p_nu, t, e, coalesce(p_voorrang, false), left(p_wie, 40), left(nullif(btrim(p_weigering), ''), 120));
  if random() < 0.005 then delete from machinekamer.gmail_budget where gepland < p_nu - interval '30 days'; end if;
  return jsonb_build_object('ok', true, 'wacht_ms', wacht);
end;
$function$;

create or replace function public.mk_gmail_budget(p_postvak text, p_deel text, p_eenheden integer, p_max_wacht_ms integer default 60000,
  p_voorrang boolean default false, p_wie text default null, p_weigering text default null, p_pauze_ms integer default 0)
 returns jsonb language sql security definer set search_path to ''
as $function$
  select machinekamer.gmail_budget_plan(p_postvak, p_deel, p_eenheden, p_max_wacht_ms, p_voorrang, p_wie, p_weigering, p_pauze_ms, clock_timestamp());
$function$;
revoke all on function machinekamer.gmail_budget_plan(text, text, integer, integer, boolean, text, text, integer, timestamptz) from public;
revoke all on function public.mk_gmail_budget(text, text, integer, integer, boolean, text, text, integer) from public;
grant execute on function public.mk_gmail_budget(text, text, integer, integer, boolean, text, text, integer) to service_role;
insert into supabase_migrations.schema_migrations(version, name) values ('20261225230000', 'gmail_budget_wv5161') on conflict do nothing;
notify pgrst, 'reload schema';
