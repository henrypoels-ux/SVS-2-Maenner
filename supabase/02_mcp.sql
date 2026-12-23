-- Zugang für den Claude-Connector. Nur mit geheimem Schlüssel (gespeichert wird nur der Hash).
begin;
create table if not exists public.kasse_mcp_key (id int primary key default 1 check (id = 1), hash text not null);
alter table public.kasse_mcp_key enable row level security;   -- keine Policy = kein direkter Zugriff

create or replace function public.kasse_mcp_neuer_schluessel() returns text
language plpgsql security definer set search_path = public as $$
declare k text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  insert into kasse_mcp_key(id, hash) values (1, encode(sha256(convert_to(k,'UTF8')),'hex'))
  on conflict (id) do update set hash = excluded.hash;
  return k;
end $$;

create or replace function public.kasse_mcp_check(p_token text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from kasse_mcp_key where hash = encode(sha256(convert_to(coalesce(p_token,''),'UTF8')),'hex'))
  then raise exception 'token'; end if;
end $$;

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
    'config',    (select to_jsonb(c) from config c limit 1));
end $$;

-- Alles in einer Transaktion: entweder wird der ganze Stapel gebucht oder nichts
create or replace function public.kasse_mcp_buchen(p_token text, p_strafen jsonb default '[]', p_einzahlungen jsonb default '[]', p_sonstige jsonb default '[]')
returns jsonb language plpgsql security definer set search_path = public as $$
declare z jsonb; n_s int := 0; n_e int := 0; n_x int := 0;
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
  return jsonb_build_object('strafen', n_s, 'einzahlungen', n_e, 'sonstige', n_x);
end $$;

create or replace function public.kasse_mcp_loeschen(p_token text, p_art text, p_ids text[])
returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform kasse_mcp_check(p_token);
  if p_art = 'strafe' then delete from strafen where id::text = any(p_ids) and ref_theke is null and ref_ausgabe is null;
  elsif p_art = 'einzahlung' then delete from einnahmen where id::text = any(p_ids);
  elsif p_art = 'sonstige' then delete from sonstige where id::text = any(p_ids);
  else raise exception 'art'; end if;
  get diagnostics n = row_count;
  return n;
end $$;

revoke all on function public.kasse_mcp_neuer_schluessel() from public, anon, authenticated;
revoke all on function public.kasse_mcp_check(text) from public, anon, authenticated;
commit;
