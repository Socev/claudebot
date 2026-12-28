-- wv5318 (David 28-12-2026: "echt meer de hele route"): de weg van elke rit, gemeten door Onderweg. Eigen tabellen: de proef naast Tasker (locatie_app) en
-- het invoerslot (locatie) zien er niets van. Bewaartermijn 90 dagen, zoals voor de locatie is afgesproken; opruimen gebeurt bij het einde van een rit.
create table if not exists secondbrain.locatie_rit (
  apparaat text not null, id bigint not null,   -- id = begin in ms (telefoonklok)
  begin timestamptz not null, eind timestamptz, ontvangen timestamptz not null default now(),
  begin_reden text, eind_reden text,             -- rit (Onderweg open), auto (Bluetooth), lader | klaar, stil, uit, weg
  batterij_begin int, batterij_eind int, laadt_begin boolean, laadt_eind boolean,
  verbruik_begin jsonb, verbruik_eind jsonb,     -- Androids teller over Onderweg: zo is wat een rit kost los te zien van de proef
  primary key (apparaat, id)
);
create table if not exists secondbrain.locatie_punt (
  apparaat text not null, gemeten timestamptz not null, rit bigint,   -- rit leeg = losse meting bij een vraag
  lat double precision not null, lon double precision not null, nauwkeurigheid_m real, snelheid_ms real, koers int, laadt boolean,
  ontvangen timestamptz not null default now(),
  primary key (apparaat, gemeten)                -- een herhaalde verzending telt niet dubbel
);
create index if not exists locatie_punt_gemeten on secondbrain.locatie_punt (gemeten);
create table if not exists secondbrain.locatie_navigatie (apparaat text not null, gekozen timestamptz not null, naam text not null, primary key (apparaat, gekozen));
alter table secondbrain.locatie_rit enable row level security;
alter table secondbrain.locatie_punt enable row level security;
alter table secondbrain.locatie_navigatie enable row level security;

create or replace function public.sb_locatie_route(p jsonb) returns jsonb
 language plpgsql security definer set search_path to '' as $f$
declare a text := p->>'apparaat'; r jsonb; n int := 0; k int; t timestamptz;
begin
  if a is null then raise exception 'apparaat ontbreekt'; end if;
  for r in select * from jsonb_array_elements(coalesce(p->'regels', '[]'::jsonb)) limit 400 loop
    t := to_timestamp((r->>'t')::double precision / 1000);
    continue when t > now() + interval '5 minutes' or t < now() - interval '90 days';
    if r->>'k' = 'p' then
      insert into secondbrain.locatie_punt (apparaat, gemeten, rit, lat, lon, nauwkeurigheid_m, snelheid_ms, koers, laadt)
      values (a, t, nullif((r->>'r')::bigint, 0), (r->>'lat')::double precision, (r->>'lon')::double precision, (r->>'acc')::real, (r->>'spd')::real, (r->>'koers')::int, (r->>'laadt')::boolean)
      on conflict (apparaat, gemeten) do update set rit = coalesce(secondbrain.locatie_punt.rit, excluded.rit);
    elsif r->>'k' = 'b' then
      insert into secondbrain.locatie_rit (apparaat, id, begin, begin_reden, batterij_begin, laadt_begin, verbruik_begin)
      values (a, (r->>'r')::bigint, t, r->>'reden', (r->>'bat')::int, (r->>'laadt')::boolean, r->'verbruik')
      on conflict (apparaat, id) do update set begin_reden = coalesce(secondbrain.locatie_rit.begin_reden, excluded.begin_reden), batterij_begin = coalesce(secondbrain.locatie_rit.batterij_begin, excluded.batterij_begin),
        laadt_begin = coalesce(secondbrain.locatie_rit.laadt_begin, excluded.laadt_begin), verbruik_begin = coalesce(secondbrain.locatie_rit.verbruik_begin, excluded.verbruik_begin);
    elsif r->>'k' = 'e' then
      insert into secondbrain.locatie_rit (apparaat, id, begin, eind, eind_reden, batterij_eind, laadt_eind, verbruik_eind)
      values (a, (r->>'r')::bigint, to_timestamp((r->>'r')::double precision / 1000), t, r->>'reden', (r->>'bat')::int, (r->>'laadt')::boolean, r->'verbruik')
      on conflict (apparaat, id) do update set eind = excluded.eind, eind_reden = excluded.eind_reden, batterij_eind = excluded.batterij_eind, laadt_eind = excluded.laadt_eind, verbruik_eind = excluded.verbruik_eind;
      delete from secondbrain.locatie_punt where gemeten < now() - interval '90 days';
      delete from secondbrain.locatie_rit where begin < now() - interval '90 days';
      delete from secondbrain.locatie_navigatie where gekozen < now() - interval '90 days';
    elsif r->>'k' = 'n' then
      insert into secondbrain.locatie_navigatie (apparaat, gekozen, naam) values (a, t, left(r->>'naam', 80)) on conflict do nothing;
    else continue;
    end if;
    get diagnostics k = row_count; n := n + k;
  end loop;
  return jsonb_build_object('nieuw', n);
end $f$;
revoke all on function public.sb_locatie_route(jsonb) from public;
grant execute on function public.sb_locatie_route(jsonb) to service_role;
insert into supabase_migrations.schema_migrations(version, name) values ('20261228230000', 'locatie_route_wv5318') on conflict do nothing;
notify pgrst, 'reload schema';
