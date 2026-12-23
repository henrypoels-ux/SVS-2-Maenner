-- PayPal -> Bank: Datum je Übertrag, auch über den Connector buchbar.
begin;
alter table public.transfers add column if not exists datum date;
alter table public.transfers alter column datum set default current_date;
-- Übertrag 1.000 € laut Kontoauszug am 12.10.2026 eingegangen
update public.transfers set datum = '2026-10-12' where id = 2 and betrag = 1000 and datum is null;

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
    'config',    (select to_jsonb(c) from config c limit 1));
end $$;

drop function if exists public.kasse_mcp_buchen(text, jsonb, jsonb, jsonb);
create or replace function public.kasse_mcp_buchen(p_token text, p_strafen jsonb default '[]', p_einzahlungen jsonb default '[]', p_sonstige jsonb default '[]', p_uebertraege jsonb default '[]')
returns jsonb language plpgsql security definer set search_path = public as $$
declare z jsonb; n_s int := 0; n_e int := 0; n_x int := 0; n_u int := 0;
begin
  perform kasse_mcp_check(p_token);
  for z in select * from jsonb_array_elements(p_strafen) loop
    insert into strafen (player_id, typ, grund, betrag, datum, anmerkung, erfasst_von)
    select player_id, typ, grund, betrag, datum, anmerkung, 'Claude'
    from jsonb_populate_record(null::public.strafen, z);
    n_s := n_s + 1;
  end loop;
  for z in select * from jsonb_array_elements(p_einzahlungen) loop
    insert into einnahmen (player_id, monat, datum, bank, paypal)
    select player_id, monat, datum, bank, paypal from jsonb_populate_record(null::public.einnahmen, z);
    n_e := n_e + 1;
  end loop;
  for z in select * from jsonb_array_elements(p_sonstige) loop
    insert into sonstige (text, betrag, quelle, datum)
    select text, betrag, quelle, datum from jsonb_populate_record(null::public.sonstige, z);
    n_x := n_x + 1;
  end loop;
  for z in select * from jsonb_array_elements(p_uebertraege) loop
    insert into transfers (monat, datum, betrag)
    select monat, datum, betrag from jsonb_populate_record(null::public.transfers, z);
    n_u := n_u + 1;
  end loop;
  return jsonb_build_object('strafen', n_s, 'einzahlungen', n_e, 'sonstige', n_x, 'uebertraege', n_u);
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
  else raise exception 'art'; end if;
  get diagnostics n = row_count;
  return n;
end $$;
commit;
select (select count(*) from transfers) as uebertraege, (select count(datum) from transfers) as mit_datum, (select count(*) from pg_proc where proname='kasse_mcp_buchen') as buchen_varianten;
