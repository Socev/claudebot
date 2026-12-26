-- wv5171 (26-12-2026): proef met Googles eigen MCP-toegang tot Davids privé-Gmail (alleen lezen). Drie dingen in één tabel: de dagteller, de
-- minuutteller en de meting van de meeloopweek. Google staat toe: 5.000 verzoeken per dag per project (dag loopt op Californische tijd, dus tot 09:00
-- hier) en 15.000 eenheden per minuut. Verdeling: agenten samen hooguit 3.000 per dag en 10.000 per minuut; de rest is voor gesprekken met David.
-- Een aanroep telt vanaf het boeken. Teruggegeven wordt alleen wat geen HTTP 200 kreeg; een fout binnen HTTP 200 telt bij Google wél mee
-- (limietpagina 9-12-2026). Bewaard: aantallen, tijden en mail-id's; geen adressen, onderwerpen, zoekvragen of tekst.
-- Schakelaar (één rij): uit = alles gewone weg, mee = gewone weg antwoordt en MCP draait mee, mcp = MCP antwoordt.
-- Terug: python3 /opt/data/mk-scripts/gmail-mcp.py zet uit
create table if not exists machinekamer.gmail_mcp_stand (
  een boolean primary key default true check (een),
  stand text not null check (stand in ('uit', 'mee', 'mcp')), sinds timestamptz not null default now(), door text
);
insert into machinekamer.gmail_mcp_stand (stand, door) values ('uit', 'wv5171') on conflict do nothing;
create table if not exists machinekamer.gmail_mcp (
  id bigint generated always as identity primary key,
  gevraagd timestamptz not null, gepland timestamptz not null, dag date not null,
  stand text not null, deel text not null check (deel in ('gesprek', 'agent')), actie text not null, herkomst text,
  verzoeken integer not null check (verzoeken >= 0), eenheden integer not null check (eenheden >= 0),
  uitkomst text not null default 'open', http integer, ms integer, meting jsonb
);
create index if not exists gmail_mcp_dag on machinekamer.gmail_mcp (dag);
create index if not exists gmail_mcp_gepland on machinekamer.gmail_mcp (gepland);

create or replace function machinekamer.gmail_mcp_plan(p_actie text, p_herkomst text, p_verzoeken integer, p_eenheden integer, p_max_wacht_ms integer, p_stand text, p_nu timestamptz)
 returns jsonb language plpgsql set search_path to ''
as $function$
declare
  w constant interval := interval '62 seconds';
  v_stand text; v_deel text; v_dag date; v_op timestamptz; n_alles integer; n_agent integer; v_vrij integer; grens integer; t timestamptz; volgende timestamptz; wacht integer; v_id bigint; v_over_ms bigint;
begin
  select s.stand into v_stand from machinekamer.gmail_mcp_stand s;
  if v_stand is distinct from p_stand then return jsonb_build_object('ok', false, 'reden', 'uit', 'stand', v_stand, 'wacht_ms', 0); end if;   -- intussen omgezet
  v_deel := case when p_herkomst = 'gesprek' then 'gesprek' else 'agent' end;
  v_dag := (p_nu at time zone 'America/Los_Angeles')::date;
  v_op := (v_dag + 1)::timestamp at time zone 'America/Los_Angeles';
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('gmail_mcp'));
  select coalesce(sum(m.verzoeken), 0), coalesce(sum(m.verzoeken) filter (where m.deel = 'agent'), 0) into n_alles, n_agent from machinekamer.gmail_mcp m where m.dag = v_dag;
  v_vrij := 5000 - n_alles;
  if v_deel = 'agent' then v_vrij := least(v_vrij, 3000 - n_agent); end if;
  if p_verzoeken > v_vrij then
    insert into machinekamer.gmail_mcp (gevraagd, gepland, dag, stand, deel, actie, herkomst, verzoeken, eenheden, uitkomst) values (p_nu, p_nu, v_dag, p_stand, v_deel, left(p_actie, 40), left(p_herkomst, 60), 0, 0, 'dag vol');
    return jsonb_build_object('ok', false, 'reden', 'dag', 'stand', v_stand, 'deel', v_deel, 'tot', v_op, 'wacht_ms', ceil(extract(epoch from (v_op - p_nu)) * 1000)::bigint);
  end if;
  grens := case when v_deel = 'agent' then 10000 else 15000 end;
  t := p_nu;
  loop   -- schuift op tot deze vraag past; geplande vragen van anderen tellen mee, dus nooit over de grens
    exit when (select coalesce(sum(m.eenheden), 0) from machinekamer.gmail_mcp m where m.gepland > t - w) + least(p_eenheden, grens) <= grens;
    select min(m.gepland) + w into volgende from machinekamer.gmail_mcp m where m.gepland > t - w and m.eenheden > 0;
    exit when volgende is null;
    t := volgende;
  end loop;
  wacht := greatest(0, ceil(extract(epoch from (t - p_nu)) * 1000))::integer;
  if wacht > greatest(coalesce(p_max_wacht_ms, 60000), 0) then
    insert into machinekamer.gmail_mcp (gevraagd, gepland, dag, stand, deel, actie, herkomst, verzoeken, eenheden, uitkomst) values (p_nu, p_nu, v_dag, p_stand, v_deel, left(p_actie, 40), left(p_herkomst, 60), 0, 0, 'minuut vol');
    return jsonb_build_object('ok', false, 'reden', 'minuut', 'stand', v_stand, 'deel', v_deel, 'wacht_ms', wacht);
  end if;
  insert into machinekamer.gmail_mcp (gevraagd, gepland, dag, stand, deel, actie, herkomst, verzoeken, eenheden)
  values (p_nu, t, (t at time zone 'America/Los_Angeles')::date, p_stand, v_deel, left(p_actie, 40), left(p_herkomst, 60), p_verzoeken, p_eenheden) returning id into v_id;
  if random() < 0.005 then delete from machinekamer.gmail_mcp where gevraagd < p_nu - interval '60 days'; end if;
  return jsonb_build_object('ok', true, 'id', v_id, 'stand', v_stand, 'deel', v_deel, 'wacht_ms', wacht, 'vrij', v_vrij - p_verzoeken);
end;
$function$;

create or replace function public.mk_gmail_mcp_neem(p_actie text, p_herkomst text, p_verzoeken integer, p_eenheden integer, p_max_wacht_ms integer, p_stand text)
 returns jsonb language sql security definer set search_path to ''
as $function$ select machinekamer.gmail_mcp_plan(p_actie, p_herkomst, greatest(p_verzoeken, 0), greatest(p_eenheden, 0), p_max_wacht_ms, p_stand, clock_timestamp()); $function$;

create or replace function public.mk_gmail_mcp_klaar(p_id bigint, p_uitkomst text, p_terug integer, p_http integer, p_ms integer, p_meting jsonb default null)
 returns void language sql security definer set search_path to ''
as $function$
  update machinekamer.gmail_mcp set uitkomst = left(p_uitkomst, 60), verzoeken = greatest(0, verzoeken - greatest(0, coalesce(p_terug, 0))), http = p_http, ms = p_ms, meting = p_meting
   where id = p_id and uitkomst = 'open';
$function$;

create or replace function public.mk_gmail_mcp_stand() returns jsonb language sql stable security definer set search_path to ''
as $function$ select jsonb_build_object('stand', s.stand) from machinekamer.gmail_mcp_stand s; $function$;

revoke all on function public.mk_gmail_mcp_neem(text, text, integer, integer, integer, text), public.mk_gmail_mcp_klaar(bigint, text, integer, integer, integer, jsonb), public.mk_gmail_mcp_stand() from public;
grant execute on function public.mk_gmail_mcp_neem(text, text, integer, integer, integer, text), public.mk_gmail_mcp_klaar(bigint, text, integer, integer, integer, jsonb), public.mk_gmail_mcp_stand() to service_role;

-- wie vroeg het? (gesprek | agent | pod | pod:<deel>); de oude functie met drie velden gaat eruit, anders is de aanroep dubbelzinnig
alter table machinekamer.luik_log add column if not exists herkomst text;
drop function if exists public.mk_luik_log(text, integer, text);
create or replace function public.mk_luik_log(p_actie text, p_aantal integer default null, p_fout text default null, p_herkomst text default null)
 returns void language sql security definer set search_path to 'machinekamer', 'public'
as $function$
  insert into machinekamer.luik_log (actie, aantal, fout, herkomst)
  values (nullif(btrim(p_actie), ''), p_aantal, nullif(btrim(coalesce(p_fout, '')), ''), left(nullif(btrim(coalesce(p_herkomst, '')), ''), 60));
$function$;
revoke all on function public.mk_luik_log(text, integer, text, text) from public;
grant execute on function public.mk_luik_log(text, integer, text, text) to service_role;
