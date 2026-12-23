-- Mehrere Einzahlungen je Spieler & Monat + Eingangsdatum. Vorhandene Daten bleiben erhalten.
begin;
do $$
declare r record;
begin
  -- Eindeutigkeit (player_id, monat) entfernen, egal wie sie heißt
  for r in
    select i.indexrelid::regclass as idx, c.conname
    from pg_index i
    left join pg_constraint c on c.conindid = i.indexrelid and c.conrelid = i.indrelid
    where i.indrelid = 'public.einnahmen'::regclass and i.indisunique and not i.indisprimary
      and (select array_agg(a.attname::text order by a.attname::text) from pg_attribute a
           where a.attrelid = i.indrelid and a.attnum = any(i.indkey)) = array['monat','player_id']
  loop
    if r.conname is not null then execute format('alter table public.einnahmen drop constraint %I', r.conname);
    else execute format('drop index %s', r.idx); end if;
  end loop;
end $$;
alter table public.einnahmen add column if not exists datum date;          -- Altbestand bleibt ohne Datum
alter table public.einnahmen alter column datum set default current_date;
commit;
