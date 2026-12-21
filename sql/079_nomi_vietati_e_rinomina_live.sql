-- 079: nomi vietati (giochi di parole) e correzione dei nomi dal live.
--
-- 1) Nomi vietati. Nomi come "Thomas Turbato" sono fatti di parole vere, quindi le regole
--    della 077 non li vedono. Ora:
--    * una LISTA modificabile dal Super Admin (Iscrizioni classi > Nomi vietati), confrontata
--      sul nome completo senza spazi, accenti e maiuscole ("Thomas Turbato" = "thomasturbato");
--    * un controllo sulle parolacce nascoste A CAVALLO tra nome e cognome
--      ("Tomas" + "Turbato" -> "tomasTURBato" contiene "masturb"). Solo a cavallo, così
--      cognomi veri come Cazzaniga restano validi.
--    Vale solo per il link della classe (submit_class_registration).
-- 2) Rinomina dal live: rename_match_player corregge il nome di un giocatore di una partita
--    non conclusa. Possono farlo il Super Admin e chi gestisce la partita (anche gli account
--    palestra), come per add_match_players (sql/076). Il giocatore resta lo stesso: punti,
--    falli e presenze già segnati restano suoi. Le rose confermate e i tornei archiviati
--    restano bloccati dai trigger esistenti.
-- Da incollare nel SQL Editor di Supabase. Si può rieseguire.

-- Chiave di confronto: solo lettere minuscole senza accenti.
create or replace function private.itsos_name_key(p_text text)
returns text language sql immutable set search_path='' as $$
  select regexp_replace(lower(translate(coalesce(p_text,''),
    'ÀÁÂÃÄÅàáâãäåÈÉÊËèéêëÌÍÎÏìíîïÒÓÔÕÖòóôõöÙÚÛÜùúûüÝýÿÑñÇç',
    'AAAAAAaaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuYyyNnCc')), '[^a-z]', '', 'g');
$$;
revoke all on function private.itsos_name_key(text) from public, anon, authenticated;

create table if not exists private.itsos_banned_names (
  name_key text primary key check (char_length(name_key) between 3 and 80),
  label text not null,
  created_at timestamptz not null default now()
);
revoke all on private.itsos_banned_names from public, anon, authenticated;

insert into private.itsos_banned_names(name_key, label) values
  ('thomasturbato', 'Thomas Turbato'),
  ('tomasturbato', 'Tomas Turbato')
on conflict (name_key) do nothing;

-- Motivo del rifiuto del nome completo, oppure null.
create or replace function private.itsos_full_name_problem(p_first text, p_last text)
returns text language plpgsql stable security definer set search_path='' as $$
declare
  v_first text := private.itsos_name_key(p_first);
  v_full text := v_first || private.itsos_name_key(p_last);
  v_cut integer := char_length(v_first);
  v_piece text;
  v_pos integer;
begin
  if exists(select 1 from private.itsos_banned_names b where position(b.name_key in v_full) > 0) then
    return 'questo nome non è accettabile';
  end if;
  foreach v_piece in array array['masturb','pompin','sborr','minchi','cazzo','puttan','vaffanc',
                                 'coglion','stronz','inculat','scopat'] loop
    v_pos := position(v_piece in v_full);
    while v_pos > 0 loop
      -- solo se la parola inizia nel nome e finisce nel cognome
      if v_pos <= v_cut and v_pos + char_length(v_piece) - 1 > v_cut then
        return 'questo nome non è accettabile';
      end if;
      v_pos := case when position(v_piece in substr(v_full, v_pos + 1)) > 0
                    then v_pos + position(v_piece in substr(v_full, v_pos + 1)) else 0 end;
    end loop;
  end loop;
  return null;
end $$;
revoke all on function private.itsos_full_name_problem(text, text) from public, anon, authenticated;

-- Link della classe: stessa funzione della 077 con in più il controllo sul nome completo.
create or replace function public.submit_class_registration(p_code text, p_roster jsonb, p_captain text, p_class_key text default null)
returns text language plpgsql security definer set search_path='' as $$
declare
 v_inv public.class_invites%rowtype;
 v_names text[] := '{}';
 v_captain text := btrim(coalesce(p_captain,''));
 v_n integer;
 v_key text;
 v_dup text;
 v_existing public.class_registrations%rowtype;
 v_item jsonb;
 v_first text;
 v_last text;
 v_problem text;
 v_row integer := 0;
begin
 select * into v_inv from public.class_invites
 where access_code = lower(btrim(coalesce(p_code,''))) and is_active
 and (expires_at is null or expires_at>now()) for update;
 if not found then raise exception 'Codice classe non valido o scaduto'; end if;
 v_key := private.itsos_registration_class(v_inv.id, p_class_key);
 if jsonb_typeof(p_roster) <> 'array' or jsonb_array_length(p_roster) not between 1 and 40
 then raise exception 'La squadra deve avere da 1 a 40 componenti'; end if;
 for v_item in select value from jsonb_array_elements(p_roster) loop
   v_row := v_row + 1;
   if jsonb_typeof(v_item) = 'object' then
     v_first := coalesce(v_item->>'nome',''); v_last := coalesce(v_item->>'cognome','');
   elsif jsonb_typeof(v_item) = 'string' then
     v_first := split_part(btrim(v_item #>> '{}'), ' ', 1);
     v_last := btrim(substr(btrim(v_item #>> '{}'), char_length(v_first) + 1));
   else raise exception 'Riga %: componente non valido', v_row; end if;
   v_problem := coalesce(private.itsos_name_part_problem(v_first, 'il nome'),
                         private.itsos_name_part_problem(v_last, 'il cognome'),
                         private.itsos_full_name_problem(v_first, v_last));
   if v_problem is not null then raise exception 'Riga %: %', v_row, v_problem; end if;
   v_names := v_names || (private.itsos_name_part_clean(v_first) || ' ' || private.itsos_name_part_clean(v_last));
 end loop;
 select count(distinct lower(t)) into v_n from unnest(v_names) t;
 if v_n <> array_length(v_names,1) then raise exception 'Non sono ammessi nominativi duplicati'; end if;
 if v_key <> '' then v_captain := '';
 else
   if v_captain <> '' and v_captain !~ ' ' then v_captain := ''; end if;
   v_captain := private.itsos_name_part_clean(split_part(v_captain,' ',1)) || ' ' ||
                private.itsos_name_part_clean(btrim(substr(v_captain, char_length(split_part(v_captain,' ',1)) + 1)));
   if btrim(v_captain) = '' or not exists(select 1 from unnest(v_names) t where lower(t)=lower(v_captain))
   then raise exception 'Seleziona come capitano un componente della squadra'; end if;
   select t into v_captain from unnest(v_names) t where lower(t)=lower(v_captain) limit 1;
 end if;
 select t into v_dup from unnest(v_names) t
 where exists(select 1 from public.class_registrations o, jsonb_array_elements_text(o.roster) x(n)
              where o.invite_id=v_inv.id and o.class_key<>v_key and o.status<>'rejected'
                and lower(btrim(x.n))=lower(t))
 limit 1;
 if v_dup is not null then raise exception '% e gia nella rosa di un''altra classe della squadra', v_dup; end if;
 select * into v_existing from public.class_registrations where invite_id=v_inv.id and class_key=v_key for update;
 if found and v_existing.status='approved' then raise exception 'Iscrizione gia confermata dai docenti'; end if;
 if found and v_existing.submitted_at > now()-interval '20 seconds'
 then raise exception 'Attendi qualche secondo prima di inviare nuovamente'; end if;
 insert into public.class_registrations(invite_id,class_key,sport_id,class_name,roster,captain_name)
 values (v_inv.id,v_key,v_inv.sport_id,v_inv.class_name,to_jsonb(v_names),v_captain)
 on conflict(invite_id,class_key) do update set roster=excluded.roster,captain_name=excluded.captain_name,
   submitted_at=now(),status='pending',decision_note=null,decided_by=null,decided_at=null;
 return 'pending';
end $$;

-- Gestione della lista (solo Super Admin).
create or replace function public.list_banned_names()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if public.current_admin_role() is distinct from 'super_admin' then raise exception 'Accesso non autorizzato'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('key', name_key, 'label', label) order by label)
                   from private.itsos_banned_names), '[]'::jsonb);
end $$;

create or replace function public.add_banned_name(p_name text)
returns text language plpgsql security definer set search_path='' as $$
declare v_label text := btrim(regexp_replace(coalesce(p_name,''), '\s+', ' ', 'g'));
        v_key text := private.itsos_name_key(p_name);
begin
  if public.current_admin_role() is distinct from 'super_admin' then raise exception 'Accesso non autorizzato'; end if;
  if char_length(v_key) not between 3 and 80 then raise exception 'Scrivi un nome di almeno 3 lettere'; end if;
  insert into private.itsos_banned_names(name_key, label) values (v_key, left(v_label, 80))
  on conflict (name_key) do nothing;
  return v_key;
end $$;

create or replace function public.remove_banned_name(p_key text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if public.current_admin_role() is distinct from 'super_admin' then raise exception 'Accesso non autorizzato'; end if;
  delete from private.itsos_banned_names where name_key = p_key;
end $$;

revoke all on function public.list_banned_names() from public, anon;
revoke all on function public.add_banned_name(text) from public, anon;
revoke all on function public.remove_banned_name(text) from public, anon;
grant execute on function public.list_banned_names() to authenticated;
grant execute on function public.add_banned_name(text) to authenticated;
grant execute on function public.remove_banned_name(text) to authenticated;

-- Correzione del nome dal live.
create or replace function public.rename_match_player(p_match_id bigint, p_player_id bigint, p_name text)
returns text language plpgsql security definer set search_path='' as $$
declare
  v_name text := btrim(regexp_replace(coalesce(p_name,''), '\s+', ' ', 'g'));
  v_team bigint;
begin
  if auth.uid() is null or not private.itsos_can_operate_match(p_match_id) then
    raise exception 'Accesso non autorizzato';
  end if;
  select p.team_id into v_team from public.players p
   join public.matches m on m.id = p_match_id and p.team_id in (m.home_team_id, m.away_team_id)
   where p.id = p_player_id;
  if v_team is null then raise exception 'Il giocatore non gioca questa partita'; end if;
  if exists (select 1 from public.matches m where m.id = p_match_id and m.is_finished) then
    raise exception 'Partita già conclusa: il nome non si modifica più da qui';
  end if;
  if char_length(v_name) not between 2 and 80 then raise exception 'Scrivi nome e cognome (da 2 a 80 caratteri)'; end if;
  if exists (select 1 from public.players p where p.team_id = v_team and p.id <> p_player_id
             and lower(p.full_name) = lower(v_name)) then
    raise exception '% è già nella rosa', v_name;
  end if;
  update public.players set full_name = v_name where id = p_player_id;
  return v_name;
end $$;
revoke all on function public.rename_match_player(bigint, bigint, text) from public, anon;
grant execute on function public.rename_match_player(bigint, bigint, text) to authenticated;
