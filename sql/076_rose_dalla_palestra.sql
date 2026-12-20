-- 076: le palestre possono scrivere i nomi dei giocatori il giorno della partita.
--
-- Prima solo il super_admin poteva salvare squadre e giocatori (RLS su teams/players),
-- quindi gli account palestra.a / palestra.b non riuscivano a completare una rosa vuota
-- dalla Procedura guidata, e senza presenze la partita non si chiude.
--
-- add_match_players aggiunge nomi (mai cancella) alle due squadre di UNA partita che
-- l'utente può gestire (private.itsos_can_operate_match: super_admin, staff assegnato o
-- account della palestra in cui si gioca). Le regole già presenti restano valide:
-- torneo archiviato e rose confermate bloccano comunque l'inserimento (trigger).
-- Da incollare nel SQL Editor di Supabase. Si può rieseguire.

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
  v_added integer := 0;
  v_captain text := nullif(lower(regexp_replace(trim(coalesce(p_captain, '')), '\s+', ' ', 'g')), '');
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

  foreach v_name in array coalesce(p_names, '{}') loop
    v_name := regexp_replace(trim(coalesce(v_name, '')), '\s+', ' ', 'g');
    continue when v_name = '';
    if length(v_name) > 80 then
      raise exception 'Nome troppo lungo: %', left(v_name, 30);
    end if;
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
