-- Ausgaben über den Connector lesen, buchen und löschen.
begin;
create or replace function public.kasse_mcp_lesen(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform kasse_mcp_check(p_token);
  return jsonb_build_object(
    'players',   (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'status',status,'art',art,'months',months)),'[]') from players),
    'katalog',   (select coalesce(jsonb_agg(to_jsonb(k) order by sort),'[]') from katalog k),
    'strafen',   (select coalesce(jsonb_agg(to_jsonb(s)),'[]') from strafen s),
    'einnahmen', (select coalesce(jsonb_agg(to_jsonb(e)),'[]') from einnahmen e),
    'sonstige',  (select coalesce(jsonb_agg(to_jsonb(x)),'[]') from sonstige x),
    'transfers', (select coalesce(jsonb_agg(to_jsonb(t)),'[]') from transfers t),
    'ausgaben',  (select coalesce(jsonb_agg(to_jsonb(a)),'[]') from ausgaben a),
    'config',    (select to_jsonb(c) from config c limit 1));
end $$;

create or replace function public.kasse_mcp_ausgabe(p_token text, p jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare r public.ausgaben; neu public.ausgaben.id%type;
begin
  perform kasse_mcp_check(p_token);
  r := jsonb_populate_record(null::public.ausgaben, p);
  if r.art = 'schiri' then
    insert into ausgaben (kategorie, betrag, quelle, datum, art, bezahlt_von, player_id)
    values (r.kategorie, r.betrag, r.quelle, r.datum, r.art, r.bezahlt_von, r.player_id) returning id into neu;
    if r.player_id is not null then
      insert into strafen (player_id, typ, grund, betrag, datum, ref_ausgabe, erfasst_von)
      values (r.player_id, 'gutschrift', 'Schiedsrichter ausgelegt', r.betrag, r.datum, neu, 'Claude');
    end if;
  else
    insert into ausgaben (kategorie, betrag, quelle, datum) values (r.kategorie, r.betrag, r.quelle, r.datum);
  end if;
  return 1;
end $$;

create or replace function public.kasse_mcp_loeschen(p_token text, p_art text, p_ids text[])
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform kasse_mcp_check(p_token);
  if p_art = 'strafe' then delete from strafen where id::text = any(p_ids) and ref_theke is null and ref_ausgabe is null;
  elsif p_art = 'einzahlung' then delete from einnahmen where id::text = any(p_ids);
  elsif p_art = 'sonstige' then delete from sonstige where id::text = any(p_ids);
  elsif p_art = 'uebertrag' then delete from transfers where id::text = any(p_ids);
  elsif p_art = 'ausgabe' then
    -- Theke-Ausgleiche nur in der App löschen
    delete from strafen where ref_ausgabe::text in (select id::text from ausgaben where id::text = any(p_ids) and kategorie <> 'Ausgleich Theke');
    delete from ausgaben where id::text = any(p_ids) and kategorie <> 'Ausgleich Theke';
  else raise exception 'art'; end if;
  get diagnostics n = row_count;
  return n;
end $$;
commit;
select (select count(*) from ausgaben) as ausgaben, (select count(*) from pg_proc where proname like 'kasse_mcp%') as funktionen;
