-- 081: stessi controlli sui nomi anche quando si aggiungono o correggono in partita.
--
-- Prima i controlli (077, 079, 080) valevano solo per il link della classe. Ora valgono anche:
--   * "Aggiungi" nel live e Procedura guidata (add_match_players)
--   * matita "Correggi il nome" nel live (rename_match_player)
-- Il nome si scrive in un solo campo: la prima parola è il nome, il resto il cognome
-- ("Maria Chiara Rossi" -> nome "Maria", cognome "Chiara Rossi"). Serve almeno nome e cognome.
-- Il nome salvato ha le iniziali maiuscole, come dal link della classe.
-- Da incollare nel SQL Editor di Supabase. Si può rieseguire.

-- Spazi ripuliti e apostrofo tipografico normalizzato.
create or replace function private.itsos_person_name_tidy(p_full text)
returns text language sql immutable set search_path='' as $$
  select btrim(regexp_replace(translate(coalesce(p_full,''), '’`´', ''''''''), '\s+', ' ', 'g'));
$$;
revoke all on function private.itsos_person_name_tidy(text) from public, anon, authenticated;

-- Motivo del rifiuto di "Nome Cognome" scritto in un solo campo, oppure null.
create or replace function private.itsos_person_name_problem(p_full text)
returns text language plpgsql stable security definer set search_path='' as $$
declare
  v text := private.itsos_person_name_tidy(p_full);
  v_first text := split_part(v, ' ', 1);
  v_last text := btrim(substr(v, char_length(split_part(v, ' ', 1)) + 1));
begin
  if v_last = '' then return 'scrivi nome e cognome'; end if;
  return coalesce(private.itsos_name_part_problem(v_first, 'il nome'),
                  private.itsos_name_part_problem(v_last, 'il cognome'),
                  private.itsos_full_name_problem(v_first, v_last));
end $$;
revoke all on function private.itsos_person_name_problem(text) from public, anon, authenticated;

create or replace function private.itsos_person_name_clean(p_full text)
returns text language sql immutable set search_path='' as $$
  select private.itsos_name_part_clean(split_part(private.itsos_person_name_tidy(p_full), ' ', 1)) || ' ' ||
         private.itsos_name_part_clean(btrim(substr(private.itsos_person_name_tidy(p_full),
           char_length(split_part(private.itsos_person_name_tidy(p_full), ' ', 1)) + 1)));
$$;
revoke all on function private.itsos_person_name_clean(text) from public, anon, authenticated;

create or replace function public.add_match_players(
  p_match_id bigint,
  p_team_id bigint,
  p_names text[],
  p_captain text default null
)
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_name text;
  v_problem text;
  v_added integer := 0;
  v_captain text := nullif(lower(private.itsos_person_name_tidy(p_captain)), '');
begin
  if auth.uid() is null or not private.itsos_can_operate_match(p_match_id) then
    raise exception 'Accesso non autorizzato';
  end if;
  if not exists (
    select 1 from public.matches m
    where m.id = p_match_id and p_team_id in (m.home_team_id, m.away_team_id)
  ) then
    raise exception 'La squadra non gioca questa partita';
  end if;
  if exists (select 1 from public.matches m where m.id = p_match_id and m.is_finished) then
    raise exception 'Partita già conclusa: la rosa non si modifica più da qui';
  end if;
  if coalesce(array_length(p_names, 1), 0) > 40 then
    raise exception 'Troppi nomi in una volta (massimo 40)';
  end if;

  -- Prima si controllano tutti i nomi: se uno è sbagliato non si salva niente.
  foreach v_name in array coalesce(p_names, '{}') loop
    continue when private.itsos_person_name_tidy(v_name) = '';
    v_problem := private.itsos_person_name_problem(v_name);
    if v_problem is not null then
      raise exception '%: %', private.itsos_person_name_tidy(v_name), v_problem;
    end if;
  end loop;

  foreach v_name in array coalesce(p_names, '{}') loop
    continue when private.itsos_person_name_tidy(v_name) = '';
    v_name := private.itsos_person_name_clean(v_name);
    if not exists (
      select 1 from public.players p
      where p.team_id = p_team_id and lower(p.full_name) = lower(v_name)
    ) then
      insert into public.players (full_name, team_id, is_captain) values (v_name, p_team_id, false);
      v_added := v_added + 1;
    end if;
  end loop;

  if v_captain is not null then
    if not exists (
      select 1 from public.players p where p.team_id = p_team_id and lower(p.full_name) = v_captain
    ) then
      raise exception 'Il capitano deve essere uno dei giocatori';
    end if;
    update public.players p
       set is_captain = (lower(p.full_name) = v_captain)
     where p.team_id = p_team_id
       and p.is_captain is distinct from (lower(p.full_name) = v_captain);
  end if;

  return v_added;
end $$;

revoke all on function public.add_match_players(bigint, bigint, text[], text) from public, anon;
grant execute on function public.add_match_players(bigint, bigint, text[], text) to authenticated;

create or replace function public.rename_match_player(p_match_id bigint, p_player_id bigint, p_name text)
returns text language plpgsql security definer set search_path='' as $$
declare
  v_name text;
  v_problem text;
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
  v_problem := private.itsos_person_name_problem(p_name);
  if v_problem is not null then
    raise exception '%: %', private.itsos_person_name_tidy(p_name), v_problem;
  end if;
  v_name := private.itsos_person_name_clean(p_name);
  if exists (select 1 from public.players p where p.team_id = v_team and p.id <> p_player_id
             and lower(p.full_name) = lower(v_name)) then
    raise exception '% è già nella rosa', v_name;
  end if;
  update public.players set full_name = v_name where id = p_player_id;
  return v_name;
end $$;
revoke all on function public.rename_match_player(bigint, bigint, text) from public, anon;
grant execute on function public.rename_match_player(bigint, bigint, text) to authenticated;
