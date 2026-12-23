-- 082 · Partite di prova per i professori (dicembre 2026)
--
-- Per ognuno dei 6 tornei crea un torneo gemello "Prova · <nome>" con due squadre
-- (Squadra Rossa con 8 giocatori già scritti, Squadra Blu vuota) e una partita.
-- I tornei di prova:
--   * sono disattivati (is_active = false): non compaiono nel sito pubblico;
--   * hanno is_practice = true: niente notifiche app/Telegram, niente promemoria,
--     niente slittamento automatico del calendario, fuori dal riepilogo serale;
--   * vivono in tornei separati: classifiche e calendario veri non cambiano.
-- Femminili in Palestra A, maschili in Palestra B (come le partite vere), così
-- gli account palestra.a / palestra.b le vedono nella Procedura guidata.
--
-- public.itsos_practice_reset(p_venue_id) rimette le partite di prova a zero e le
-- mette OGGI dalla prossima mezz'ora in poi (pulsante nella Procedura guidata).
-- Si rifiuta nei giorni in cui quella palestra ha partite vere.
--
-- Da incollare nel SQL Editor di Supabase PRIMA di unire la PR. Si può rieseguire.

begin;

alter table public.sports add column if not exists is_practice boolean not null default false;

-- 1) Notifiche app/Telegram: nessuna per le partite di prova.
do $patch$
declare d text;
begin
  d := pg_get_functiondef('private.itsos_queue_match_push'::regproc);
  if position('is_practice' in d) = 0 then
    d := replace(d, 'if TG_OP = ''INSERT'' then return new; end if;',
      'if TG_OP = ''INSERT'' then return new; end if;
  if exists (select 1 from public.sports ps where ps.id = new.sport_id and ps.is_practice) then return new; end if;');
    if position('is_practice' in d) = 0 then raise exception 'itsos_queue_match_push: testo non riconosciuto'; end if;
    execute d;
  end if;
end $patch$;

-- 2) Promemoria "tra 10 minuti": esclusi.
do $patch$
declare d text;
begin
  d := pg_get_functiondef('private.itsos_queue_match_reminders'::regproc);
  if position('is_practice' in d) = 0 then
    d := replace(d, 'where m.scheduled_start > now()',
      'where m.scheduled_start > now()
      and not exists (select 1 from public.sports ps where ps.id = m.sport_id and ps.is_practice)');
    if position('is_practice' in d) = 0 then raise exception 'itsos_queue_match_reminders: testo non riconosciuto'; end if;
    execute d;
  end if;
end $patch$;

-- 3) Slittamento automatico: una prova chiusa in ritardo non sposta le partite vere.
do $patch$
declare d text;
begin
  d := pg_get_functiondef('public.trigger_late_finish_autoshift'::regproc);
  if position('is_practice' in d) = 0 then
    d := replace(d, 'if coalesce(old.is_finished, false) = false',
      'if not exists (select 1 from public.sports ps where ps.id = new.sport_id and ps.is_practice)
    and coalesce(old.is_finished, false) = false');
    if position('is_practice' in d) = 0 then raise exception 'trigger_late_finish_autoshift: testo non riconosciuto'; end if;
    execute d;
  end if;
end $patch$;

-- 4) Riepilogo serale: solo partite vere.
do $patch$
declare d text;
begin
  d := pg_get_functiondef('public.itsos_generate_daily_recap(date)'::regprocedure);
  if position('is_practice' in d) = 0 then
    d := replace(d, 'from public.matches m',
      'from public.matches m join public.sports ps on ps.id = m.sport_id and not ps.is_practice');
    if position('is_practice' in d) = 0 then raise exception 'itsos_generate_daily_recap: testo non riconosciuto'; end if;
    execute d;
  end if;
end $patch$;

-- 5) Tornei, squadre e partite di prova (una volta sola).
do $seed$
declare
  r record; v_sport bigint; v_home bigint; v_away bigint;
  v_names text[];
begin
  for r in
    select s.* from public.sports s
    where not s.is_practice and s.is_active and s.sport_type <> 'atletica'
    order by s.id
  loop
    continue when exists (select 1 from public.sports p where p.is_practice and p.name = 'Prova · ' || r.name);
    insert into public.sports (name, year, sport_type, format, gender, is_active, has_return_match, is_practice)
    values ('Prova · ' || r.name, r.year, r.sport_type, r.format, r.gender, false, false, true)
    returning id into v_sport;
    insert into public.teams (name, sport_id) values ('Squadra Rossa', v_sport) returning id into v_home;
    insert into public.teams (name, sport_id) values ('Squadra Blu', v_sport) returning id into v_away;
    insert into public.matches (sport_id, home_team_id, away_team_id, round_name, status, operational_status,
                                quarter, duration, home_score, away_score, is_finished, live_payload, venue_id)
    values (v_sport, v_home, v_away, 'Partita di prova', 'scheduled', 'scheduled', 1, 0, 0, 0, false, '{}'::jsonb,
            (select id from public.venues where slug = case when r.gender = 'F' then 'palestra-a' else 'palestra-b' end));
  end loop;
end $seed$;

-- 6) Rimette a zero le partite di prova e le mette oggi.
create or replace function public.itsos_practice_reset(p_venue_id bigint default null)
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_role text; v_assigned bigint; v_venue bigint := p_venue_id;
  v_ids bigint[]; v_today date := (now() at time zone 'Europe/Rome')::date;
  v_start timestamptz; v_i integer := 0; r record;
  v_f text[] := array['Giulia Bianchi','Sofia Russo','Martina Ferrari','Chiara Esposito','Sara Romano','Alice Colombo','Elena Ricci','Laura Marino'];
  v_m text[] := array['Luca Bianchi','Marco Russo','Matteo Ferrari','Andrea Esposito','Davide Romano','Simone Colombo','Paolo Ricci','Giorgio Marino'];
begin
  if v_uid is not null then
    select a.ruolo, a.assigned_venue_id into v_role, v_assigned from public.admins a where a.id = v_uid;
    if v_role is null or v_role not in ('super_admin', 'match_manager') then
      raise exception 'Accesso non autorizzato';
    end if;
    if v_role = 'match_manager' then
      if v_assigned is null then raise exception 'Questo account non ha una palestra assegnata'; end if;
      v_venue := v_assigned;
    end if;
  end if;

  select array_agg(m.id) into v_ids
  from public.matches m join public.sports s on s.id = m.sport_id
  where s.is_practice and (v_venue is null or m.venue_id = v_venue);
  if v_ids is null then raise exception 'Nessuna partita di prova in questa palestra'; end if;

  if exists (
    select 1 from public.matches m join public.sports s on s.id = m.sport_id
    where not s.is_practice and coalesce(m.status, '') <> 'cancelled'
      and m.venue_id in (select x.venue_id from public.matches x where x.id = any(v_ids))
      and (m.scheduled_start at time zone 'Europe/Rome')::date = v_today
  ) then
    raise exception 'Oggi in questa palestra ci sono partite vere: le prove si fanno in un altro giorno';
  end if;

  delete from public.match_stats where match_id = any(v_ids);
  delete from public.match_captain_signatures where match_id = any(v_ids);
  delete from public.live_match_events where match_id = any(v_ids);
  delete from public.live_event_log where match_id = any(v_ids);
  delete from public.team_player_availability where match_id = any(v_ids);
  delete from public.match_checkins where match_id = any(v_ids);
  delete from public.match_status_history where match_id = any(v_ids);
  delete from public.match_reschedule_history where match_id = any(v_ids);
  delete from public.internal_notifications where match_id = any(v_ids);
  delete from public.disciplinary_suspensions d using public.matches m
    where m.id = any(v_ids) and d.sport_id = m.sport_id;

  -- Rose: Squadra Rossa torna con i suoi 8 nomi (senza capitano), Squadra Blu vuota.
  delete from public.players p using public.matches m
    where m.id = any(v_ids) and p.team_id in (m.home_team_id, m.away_team_id);
  insert into public.players (full_name, team_id, is_captain)
  select n, m.home_team_id, false
  from public.matches m join public.sports s on s.id = m.sport_id
  cross join lateral unnest(case when s.gender = 'F' then v_f else v_m end) n
  where m.id = any(v_ids);

  -- Due passaggi: riaprire una partita chiusa la rimette "in corso" (trigger), poi torna programmata.
  update public.matches set
    is_finished = false, home_score = 0, away_score = 0, quarter = 1, duration = 0,
    live_payload = '{}'::jsonb, lock_owner = null, lock_expires_at = null,
    started_at = null, finished_at = null, reopened_at = null, reopened_by = null,
    correction_reason = null, checkin_ready_at = null, delayed_detected_at = null,
    postponed_from_start = null, postponed_from_end = null, postponed_reason = null,
    official_approved_at = null, official_approved_by = null,
    scheduled_start = null, scheduled_end = null
  where id = any(v_ids);

  v_start := date_bin('5 minutes', now(), timestamptz '2000-01-01') + interval '10 minutes';
  for r in
    select m.id, m.venue_id, row_number() over (partition by m.venue_id order by m.sport_id) - 1 as k
    from public.matches m where m.id = any(v_ids)
  loop
    update public.matches set
      status = 'scheduled', operational_status = 'scheduled',
      scheduled_start = v_start + r.k * interval '30 minutes',
      scheduled_end = v_start + r.k * interval '30 minutes' + interval '25 minutes'
    where id = r.id;
    v_i := v_i + 1;
  end loop;
  return v_i;
end $function$;

revoke all on function public.itsos_practice_reset(bigint) from public, anon;
grant execute on function public.itsos_practice_reset(bigint) to authenticated;

-- Prima preparazione: tutte le prove, oggi.
select public.itsos_practice_reset();

commit;

-- Controllo:
-- select s.name, t1.name, t2.name, v.name, m.scheduled_start at time zone 'Europe/Rome'
-- from matches m join sports s on s.id = m.sport_id and s.is_practice
-- join teams t1 on t1.id = m.home_team_id join teams t2 on t2.id = m.away_team_id
-- join venues v on v.id = m.venue_id order by v.name, m.scheduled_start;
