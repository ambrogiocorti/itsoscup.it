-- 065: i nomi completi degli studenti non sono più leggibili senza login.
--
-- Prima: la tabella players era leggibile da chiunque (ruolo anon) e i nomi venivano
-- abbreviati solo nel browser. Con la chiave pubblica del sito si poteva scaricare
-- l'elenco completo di nomi e classi.
--
-- Dopo:
--   * anon non legge più public.players;
--   * il pubblico legge public.public_players, che restituisce il nome già trattato
--     secondo la privacy del torneo (sport_config.privacy_settings.player_name):
--     'abbreviated' (predefinito) -> "Mario R.", 'hidden' -> "Studente", 'full' -> nome completo;
--   * tra gli utenti con login, solo chi ha un profilo admin legge public.players.
--
-- Il sito, da questa versione, legge public_players nelle pagine pubbliche e players
-- solo dopo il login admin. Applicare DOPO aver pubblicato il sito aggiornato.
-- Verificare prima in un ambiente di prova. Nessun dato viene modificato.
begin;

create or replace function public.public_player_display_name(p_full_name text, p_team_id bigint)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_mode text;
  v_raw text;
  v_parts text[];
  v_out text;
  i integer;
begin
  begin
    select sc.privacy_settings::text
      into v_raw
      from public.teams t
      join public.sport_config sc on sc.sport_id = t.sport_id
     where t.id = p_team_id;
    v_mode := coalesce(v_raw::jsonb ->> 'player_name', 'abbreviated');
  exception when others then
    v_mode := 'abbreviated';
  end;

  if v_mode not in ('full', 'abbreviated', 'hidden') then
    v_mode := 'abbreviated';
  end if;

  v_parts := regexp_split_to_array(btrim(coalesce(p_full_name, '')), '\s+');
  if btrim(coalesce(p_full_name, '')) = '' or v_mode = 'hidden' then
    return 'Studente';
  end if;
  if v_mode = 'full' then
    return btrim(p_full_name);
  end if;

  if array_length(v_parts, 1) = 1 then
    return left(v_parts[1], 1) || '.';
  end if;
  v_out := v_parts[1];
  for i in 2 .. array_length(v_parts, 1) loop
    v_out := v_out || ' ' || left(v_parts[i], 1) || '.';
  end loop;
  return v_out;
end;
$$;

revoke all on function public.public_player_display_name(text, bigint) from public;
grant execute on function public.public_player_display_name(text, bigint) to anon, authenticated;

-- Vista pubblica: stesse colonne usate dalle pagine pubbliche, con il nome già trattato.
-- La colonna si chiama ancora full_name per non cambiare il formato dei dati nel sito.
-- È volutamente una vista "security definer" (security_invoker = false): legge players
-- per conto del pubblico ma espone solo queste colonne e il nome trattato.
drop view if exists public.public_players;
create view public.public_players
with (security_invoker = false, security_barrier = true)
as
select p.id,
       p.team_id,
       p.is_captain,
       public.public_player_display_name(p.full_name, p.team_id) as full_name
  from public.players p;

comment on view public.public_players is
  'Rose pubbliche: nome secondo la privacy del torneo. Il pubblico non legge public.players.';

revoke all on public.public_players from public, anon, authenticated;
grant select on public.public_players to anon, authenticated;

-- Il pubblico non legge più la tabella con i nomi completi.
revoke select on public.players from anon;

-- Tra gli utenti con login, solo i profili admin leggono players.
-- Policy RESTRICTIVE: si somma (AND) alle policy di lettura già presenti.
drop policy if exists players_read_admin_only on public.players;
create policy players_read_admin_only on public.players
  as restrictive
  for select
  to authenticated
  using (public.current_admin_role() is not null);

-- La classifica giocatori calcolata nel database non è usata dal sito e mostrerebbe
-- i nomi completi: niente accesso pubblico.
do $guard$
begin
  if to_regclass('public.v_player_ranking') is not null then
    execute 'revoke select on public.v_player_ranking from anon';
  end if;
end
$guard$;

commit;

-- Verifica dopo l'applicazione (SQL Editor):
--   set role anon; select * from public.players limit 1;          -- deve dare "permission denied"
--   set role anon; select * from public.public_players limit 3;   -- nomi abbreviati
--   reset role;
