-- wv5311 (David 28-12-2026): locatie uit Onderweg, een proef NAAST Tasker. Eigen tabellen in plaats van een bron in secondbrain.locatie: die
-- tabel wordt op een tiental plekken zonder bronfilter gelezen (rit-naar-huis, weer, sb_app_locatie, locatie_vasthouden) en
-- sb_locatie_toevoegen zet de hartslag 'locatie' en leert het thuispunt bij. Zo raakt de proef het invoerslot en waar-is-david nooit.
create table if not exists secondbrain.locatie_app (
  id bigint generated always as identity primary key,
  gemeten timestamptz not null,              -- tijd van de meting (telefoonklok)
  gebeurd timestamptz,                       -- aankomst/vertrek: het moment dat Android het gebied meldde
  ontvangen timestamptz not null default now(),
  aanleiding text not null check (aanleiding in ('aankomst','vertrek','vast','verzoek','start')),
  gebied text,                               -- aankomst/vertrek: naam uit locatie_plekken
  lat double precision, lon double precision, nauwkeurigheid_m real, snelheid_ms real,   -- leeg = geen meting gelukt
  plek text, afstand_m int,                  -- zelfde regel als Tasker: binnen straal + min(nauwkeurigheid, 100)
  duur_ms int,                               -- hoe lang de meting duurde
  batterij int, laadt boolean,
  verbruik jsonb,                            -- wat Android over Onderweg zelf bijhoudt (opgeteld sinds de laatste herstart van de teller)
  apparaat text, versie int,
  unique nulls not distinct (apparaat, gemeten, aanleiding, gebied)   -- een herhaalde verzending telt niet dubbel
);
create index if not exists locatie_app_gemeten on secondbrain.locatie_app (gemeten desc);
create table if not exists secondbrain.locatie_app_verzoek (
  id bigint generated always as identity primary key,
  gevraagd timestamptz not null default now(),
  reden text not null check (reden in ('slot','proef','eerste')),
  status int,                                -- antwoord van de pushdienst (201 = aangenomen)
  beantwoord timestamptz, meting_id bigint references secondbrain.locatie_app(id)
);
alter table secondbrain.locatie_app enable row level security;
alter table secondbrain.locatie_app_verzoek enable row level security;

create or replace function public.sb_locatie_app(p jsonb) returns jsonb
 language plpgsql security definer set search_path to '' as $f$
declare m jsonb; v_id bigint; n int := 0; v_t timestamptz; v_lat double precision; v_lon double precision; v_acc real; r record; v_plek text; v_afst int;
begin
  for m in select * from jsonb_array_elements(coalesce(p->'metingen', '[]'::jsonb)) limit 50 loop
    v_t := to_timestamp((m->>'t')::double precision / 1000);
    continue when v_t is null or v_t > now() + interval '5 minutes' or v_t < now() - interval '60 days';
    v_lat := (m->>'lat')::double precision; v_lon := (m->>'lon')::double precision; v_acc := (m->>'acc')::real;
    v_plek := null; v_afst := null;
    if v_lat is not null and v_lon is not null then
      select naam, round(secondbrain.afstand_m(v_lat, v_lon, lat, lon))::int d, straal_m into r
        from secondbrain.locatie_plekken order by secondbrain.afstand_m(v_lat, v_lon, lat, lon) limit 1;
      if found then v_afst := r.d; if r.d <= r.straal_m + least(coalesce(v_acc, 0), 100) then v_plek := r.naam; end if; end if;
    end if;
    v_id := null;
    insert into secondbrain.locatie_app (gemeten, gebeurd, aanleiding, gebied, lat, lon, nauwkeurigheid_m, snelheid_ms, plek, afstand_m, duur_ms, batterij, laadt, verbruik, apparaat, versie)
    values (v_t, case when m->>'g' is not null then to_timestamp((m->>'g')::double precision / 1000) end, m->>'reden',
            (select naam from secondbrain.locatie_plekken where id = (m->>'gebied')::bigint), v_lat, v_lon, v_acc, (m->>'spd')::real,
            v_plek, v_afst, (m->>'ms')::int, (m->>'bat')::int, (m->>'laadt')::boolean, m->'verbruik', p->>'apparaat', (p->>'v')::int)
    on conflict do nothing returning id into v_id;
    if v_id is not null then
      n := n + 1;
      if m->>'reden' = 'verzoek' then   -- een mislukte meting (zonder plaats) is wel een antwoord; lat leeg zegt dat
        update secondbrain.locatie_app_verzoek q set beantwoord = now(), meting_id = v_id
         where q.beantwoord is null and q.gevraagd between v_t - interval '30 minutes' and v_t + interval '2 minutes';
      end if;
    end if;
  end loop;
  return jsonb_build_object('nieuw', n, 'plekken', (select jsonb_agg(jsonb_build_object('id', id, 'lat', lat, 'lon', lon, 'straal', greatest(straal_m, 150)) order by id)
    from secondbrain.locatie_plekken where klasse in ('thuis', 'werk')));
end $f$;

create or replace function public.sb_locatie_app_verzoek(p_reden text, p_id bigint default null, p_status int default null) returns bigint
 language plpgsql security definer set search_path to '' as $f$
declare v bigint;
begin
  if p_id is null then insert into secondbrain.locatie_app_verzoek (reden) values (p_reden) returning id into v;
  else update secondbrain.locatie_app_verzoek set status = p_status where id = p_id returning id into v; end if;
  return v;
end $f$;
revoke all on function public.sb_locatie_app(jsonb) from public;
revoke all on function public.sb_locatie_app_verzoek(text, bigint, int) from public;
grant execute on function public.sb_locatie_app(jsonb), public.sb_locatie_app_verzoek(text, bigint, int) to service_role;
insert into supabase_migrations.schema_migrations(version, name) values ('20261228210000', 'locatie_app_wv5311') on conflict do nothing;
notify pgrst, 'reload schema';
