-- 068 · Stato automatico delle partite e notifiche (app + canale Telegram)
--
-- Da incollare in Supabase > SQL Editor DOPO aver pubblicato il sito.
-- Si può rilanciare: ogni comando sostituisce la versione precedente.
--
-- Cosa cambia:
-- 1. Aprire la schermata Live NON mette più la partita "in corso".
--    Diventa "in corso" al primo Start del tempo (o al primo punto).
--    Chiudere/ricaricare la pagina live non la rimette "programmata".
-- 2. Aprire la conferma dei capitani = "In attesa firme".
-- 3. Chiudere la partita con la conferma dei capitani = Concluso e ufficiale,
--    senza il passaggio "Rendi ufficiale".
-- 4. Una partita rinviata a cui dai un nuovo orario torna "programmata".
-- 5. Notifiche (app e canale Telegram):
--    - "Partita iniziata" quando la partita diventa in corso (una sola volta);
--    - "Tra 10 minuti in campo" 10 minuti prima dell'orario;
--    - "Partita rinviata" / "Partita annullata";
--    - "Orario cambiato" solo per spostamenti di almeno 15 minuti (o cambio
--      palestra) di partite delle prossime 24 ore. Gli spostamenti in blocco
--      fatti con giorni di anticipo non mandano più notifiche.
--    - "<squadra> segna" / "<squadra> fa punto" a ogni punto o gol (non per i
--      falli né per le correzioni con -1);
--    - "Risultato finale" resta solo sull'app, come prima.
--    Gli avvisi automatici nella pagina della classe seguono la stessa regola.
-- 6. Rinvio automatico: una partita mai iniziata un'ora dopo la fine prevista
--    diventa "Rinviata". L'annullamento resta un pulsante.
-- 7. Le partite successive si spostano solo per chiusure oltre 10 minuti di ritardo.

-- ---------------------------------------------------------------------------
-- Colonne per l'invio al canale Telegram
alter table public.itsos_push_events add column if not exists telegram_text text;
alter table public.itsos_push_events add column if not exists telegram_sent_at timestamptz;
alter table public.itsos_push_events add column if not exists telegram_error text;

-- ---------------------------------------------------------------------------
-- 1. Aprire il live non cambia lo stato
create or replace function public.acquire_match_lock(match_id bigint, ttl_seconds integer)
returns table(success boolean, lock_owner uuid, lock_expires_at timestamptz, lock_version integer, status text, message text)
language plpgsql security definer set search_path = public as $$
declare
  v_now timestamptz := now();
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return query select false, null::uuid, null::timestamptz, 0, 'scheduled'::text, 'Utente non autenticato';
    return;
  end if;

  if not public.can_manage_matches() then
    return query select false, null::uuid, null::timestamptz, 0, 'scheduled'::text, 'Permessi insufficienti';
    return;
  end if;

  update public.matches m
  set lock_owner = v_uid,
      lock_expires_at = v_now + make_interval(secs => greatest(ttl_seconds, 20))
  where m.id = match_id
    and (m.lock_owner is null or m.lock_expires_at is null or m.lock_expires_at < v_now or m.lock_owner = v_uid)
  returning true, m.lock_owner, m.lock_expires_at, m.lock_version, m.status, 'Lock acquisito'
  into success, lock_owner, lock_expires_at, lock_version, status, message;

  if found then
    return query select success, lock_owner, lock_expires_at, lock_version, status, message;
    return;
  end if;

  select m.lock_owner, m.lock_expires_at, m.lock_version, m.status
  into lock_owner, lock_expires_at, lock_version, status
  from public.matches m
  where m.id = match_id;

  return query select false, lock_owner, lock_expires_at, coalesce(lock_version, 0), coalesce(status, 'scheduled'::text), 'Match già in gestione da altro admin';
end;
$$;

create or replace function public.release_match_lock(match_id bigint)
returns table(success boolean, message text)
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
begin
  update public.matches m
  set lock_owner = null,
      lock_expires_at = null,
      -- Una partita già iniziata resta "in corso" anche se si chiude la pagina.
      status = case
        when m.is_finished then 'finished'
        when m.started_at is not null then m.status
        else 'scheduled'
      end
  where m.id = match_id and m.lock_owner = v_uid;

  if found then
    return query select true, 'Lock rilasciato';
  else
    return query select false, 'Nessun lock da rilasciare';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Il salvataggio live decide lo stato
create or replace function public.save_live_snapshot(match_id bigint, payload jsonb, expected_version integer)
returns table(success boolean, new_version integer, updated_at timestamptz, message text)
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_device_id text := nullif(trim(coalesce(payload #>> '{device,id}', '')), '');
  v_device_label text := nullif(trim(coalesce(payload #>> '{device,label}', '')), '');
  v_started boolean := coalesce((payload ->> 'clock_started')::boolean, false);
  v_awaiting boolean := coalesce(payload ->> 'phase', '') = 'awaiting_signatures';
begin
  update public.matches m
  set home_score = coalesce((payload ->> 'home_score')::integer, m.home_score),
      away_score = coalesce((payload ->> 'away_score')::integer, m.away_score),
      duration = coalesce((payload ->> 'duration')::integer, m.duration),
      quarter = coalesce((payload ->> 'quarter')::integer, m.quarter),
      live_payload = coalesce(payload, '{}'::jsonb),
      status = case when v_started or m.status = 'live' then 'live' else m.status end,
      started_at = case when v_started or m.status = 'live' then coalesce(m.started_at, now()) else m.started_at end,
      operational_status = case
        when not (v_started or m.status = 'live') then m.operational_status
        when v_awaiting then 'awaiting_signatures'
        else 'live'
      end,
      updated_device_id = coalesce(v_device_id, m.updated_device_id),
      updated_device_label = coalesce(v_device_label, m.updated_device_label),
      lock_version = m.lock_version + 1,
      updated_at = now()
  where m.id = match_id
    and m.lock_owner = v_uid
    and (m.lock_expires_at is null or m.lock_expires_at > now())
    and m.lock_version = expected_version
  returning true, m.lock_version, m.updated_at, 'Snapshot salvato'
  into success, new_version, updated_at, message;

  if found then
    return query select success, new_version, updated_at, message;
  else
    return query select false, null::integer, null::timestamptz, 'Versione lock non valida o lock scaduto';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3 e 4. Chiusura = ufficiale; rinviata con nuovo orario = programmata
create or replace function private.itsos_match_auto_status()
returns trigger language plpgsql set search_path = '' as $$
begin
  if coalesce(new.is_finished, false) and not coalesce(old.is_finished, false) then
    new.operational_status := 'official';
    new.official_approved_at := coalesce(new.official_approved_at, now());
    new.official_approved_by := coalesce(new.official_approved_by, auth.uid());
  elsif coalesce(old.is_finished, false) and not coalesce(new.is_finished, false) then
    -- Partita riaperta per correzione.
    new.operational_status := 'live';
    new.official_approved_at := null;
    new.official_approved_by := null;
  elsif old.operational_status = 'postponed'
    and new.operational_status is not distinct from old.operational_status
    and new.scheduled_start is distinct from old.scheduled_start
    and new.scheduled_start is not null then
    new.operational_status := 'scheduled';
  end if;
  return new;
end;
$$;

drop trigger if exists itsos_match_auto_status on public.matches;
create trigger itsos_match_auto_status
before update on public.matches
for each row execute function private.itsos_match_auto_status();

-- ---------------------------------------------------------------------------
-- 5. Notifiche
-- Testo comune: "Calcio M · 5A AFM - 5B INF"
create or replace function private.itsos_match_label(p_match public.matches)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'sport', coalesce(s.name, 'Torneo'),
    'teams', concat(coalesce(h.name, 'Squadra A'), ' - ', coalesce(a.name, 'Squadra B')),
    'venue', coalesce(v.name, 'campo da definire'),
    'time', case when p_match.scheduled_start is null then 'orario da definire'
                 else to_char(p_match.scheduled_start at time zone 'Europe/Rome', 'HH24:MI') end,
    'day', case when p_match.scheduled_start is null then ''
                else to_char(p_match.scheduled_start at time zone 'Europe/Rome', 'DD/MM') end
  )
  from (select 1) x
  left join public.sports s on s.id = p_match.sport_id
  left join public.teams h on h.id = p_match.home_team_id
  left join public.teams a on a.id = p_match.away_team_id
  left join public.venues v on v.id = p_match.venue_id;
$$;

create or replace function private.itsos_schedule_change_is_relevant(p_old public.matches, p_new public.matches)
returns boolean language sql stable set search_path = '' as $$
  select coalesce(
    not coalesce(p_new.is_finished, false)
    and coalesce(p_new.status, '') not in ('live', 'cancelled')
    and coalesce(p_new.operational_status, '') not in ('postponed', 'cancelled')
    and (
      p_new.venue_id is distinct from p_old.venue_id
      or p_old.scheduled_start is null
      or p_new.scheduled_start is null
      or abs(extract(epoch from (p_new.scheduled_start - p_old.scheduled_start))) >= 15 * 60
    )
    and (
      coalesce(p_old.operational_status, '') = 'postponed'
      or p_new.scheduled_start between now() - interval '1 hour' and now() + interval '24 hours'
      or p_old.scheduled_start between now() - interval '1 hour' and now() + interval '24 hours'
    )
    and (p_new.scheduled_start is distinct from p_old.scheduled_start or p_new.venue_id is distinct from p_old.venue_id),
  false);
$$;

create or replace function private.itsos_queue_match_push()
returns trigger language plpgsql security definer set search_path = '' as $$
-- Testi in stile app sportive (OneFootball): titolo = cosa è successo + punteggio,
-- testo = dettagli. Un salvataggio = una notifica: +3 nella pallacanestro è UNA notifica.
declare
  v_kind text; v_key text; v_title text; v_body text; v_tg text; v_href text;
  v_l jsonb;
  h public.teams; a public.teams; s public.sports;
  v_home text; v_away text; v_score text; v_icon text; v_minute text;
  v_dh integer; v_da integer;
begin
  if TG_OP = 'INSERT' then return new; end if;
  v_l := private.itsos_match_label(new);
  select * into h from public.teams where id = new.home_team_id;
  select * into a from public.teams where id = new.away_team_id;
  select * into s from public.sports where id = new.sport_id;
  v_home := coalesce(h.name, 'Casa');
  v_away := coalesce(a.name, 'Ospite');
  v_score := concat(v_home, ' ', coalesce(new.home_score, 0), '-', coalesce(new.away_score, 0), ' ', v_away);
  v_icon := case s.sport_type when 'calcio' then '⚽' when 'basket' then '🏀'
                              when 'pallavolo' then '🏐' when 'pallamano' then '🤾' else '🏆' end;
  v_minute := case when coalesce(new.duration, 0) > 0 then concat(new.duration / 60 + 1, '''') else null end;
  v_dh := coalesce(new.home_score, 0) - coalesce(old.home_score, 0);
  v_da := coalesce(new.away_score, 0) - coalesce(old.away_score, 0);

  if new.is_finished = true and (old.is_finished is distinct from true
      or new.home_score is distinct from old.home_score or new.away_score is distinct from old.away_score) then
    v_kind := 'result';
    v_key := concat('match-', new.id, '-result-', coalesce(new.home_score, 0), '-', coalesce(new.away_score, 0));
    v_title := concat('🏁 Finale: ', v_score);
    v_body := concat(v_l->>'sport', ' · ', v_l->>'venue');
    v_tg := null;
  elsif new.status = 'live' and old.status is distinct from 'live' and not coalesce(new.is_finished, false) then
    v_kind := 'live';
    v_key := concat('match-', new.id, '-live');
    v_title := concat(v_icon, ' Si parte! ', v_home, ' - ', v_away);
    v_body := concat(v_l->>'sport', ' · ', v_l->>'venue', ' · Segui la partita in diretta');
  elsif new.status = 'live' and not coalesce(new.is_finished, false) and (v_dh > 0 or v_da > 0) then
    -- Un punto/gol segnato (non i falli, non le correzioni con -1).
    v_kind := 'score';
    v_key := concat('match-', new.id, '-score-', coalesce(new.home_score, 0), '-', coalesce(new.away_score, 0));
    if s.sport_type in ('calcio', 'pallamano') then
      v_title := concat(v_icon, ' GOL! ', v_score);
      v_body := concat('Segna ', case when v_dh > 0 then v_home else v_away end);
    elsif s.sport_type = 'basket' then
      v_title := concat(v_icon, ' ', v_score);
      v_body := concat('+', greatest(v_dh, v_da), ' per ', case when v_dh > 0 then v_home else v_away end);
    else
      v_title := concat(v_icon, ' ', v_score);
      v_body := concat('Punto ', case when v_dh > 0 then v_home else v_away end);
    end if;
    if v_dh > 0 and v_da > 0 then v_body := 'Punteggio aggiornato'; end if;
    v_body := concat(v_body, case when v_minute is not null then concat(' · ', v_minute) else '' end, ' · ', v_l->>'sport');
  elsif new.operational_status in ('postponed', 'cancelled')
      and new.operational_status is distinct from old.operational_status then
    v_kind := new.operational_status;
    v_key := concat('match-', new.id, '-', new.operational_status, '-', extract(epoch from clock_timestamp())::bigint);
    v_title := concat(case when new.operational_status = 'postponed' then '⏸️ Rinviata: ' else '❌ Annullata: ' end, v_home, ' - ', v_away);
    v_body := concat(v_l->>'sport', ' · era alle ', v_l->>'time', ' del ', v_l->>'day',
      case when new.operational_status = 'postponed' then ' · Nuovo orario in arrivo' else '' end);
  elsif private.itsos_schedule_change_is_relevant(old, new) then
    v_kind := 'schedule';
    v_key := concat('match-', new.id, '-schedule-', extract(epoch from clock_timestamp())::bigint);
    v_title := concat('🕒 Nuovo orario: ', v_home, ' - ', v_away);
    v_body := concat(v_l->>'day', ' ore ', v_l->>'time', ' · ', v_l->>'venue', ' · ', v_l->>'sport');
  else
    return new;
  end if;

  if v_kind <> 'result' then v_tg := concat(v_title, chr(10), v_body); end if;
  v_href := concat('/?sport=', new.sport_id, '&match=', new.id);
  insert into public.itsos_push_events(source, event_key, title, body, href, team_ids, telegram_text)
  values ('team', v_key, left(v_title, 80), left(v_body, 190), v_href,
          array[new.home_team_id, new.away_team_id], v_tg)
  on conflict (event_key) do nothing;
  return new;
end;
$$;

drop trigger if exists itsos_push_match_change on public.matches;
create trigger itsos_push_match_change after update on public.matches
for each row execute function private.itsos_queue_match_push();

-- Promemoria 10 minuti prima (eseguito ogni minuto da pg_cron)
create or replace function private.itsos_queue_match_reminders()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_match public.matches;
  v_l jsonb;
  v_count integer := 0;
begin
  for v_match in
    select m.* from public.matches m
    where m.scheduled_start > now()
      and m.scheduled_start <= now() + interval '10 minutes'
      and not coalesce(m.is_finished, false)
      and coalesce(m.status, 'scheduled') not in ('live', 'cancelled', 'finished')
      and coalesce(m.operational_status, '') not in ('postponed', 'cancelled')
  loop
    v_l := private.itsos_match_label(v_match);
    insert into public.itsos_push_events(source, event_key, title, body, href, team_ids, telegram_text)
    values (
      'team',
      concat('match-', v_match.id, '-reminder-', to_char(v_match.scheduled_start at time zone 'Europe/Rome', 'YYYYMMDD')),
      left(concat('⏰ Tra 10 minuti: ', v_l->>'teams'), 80),
      concat('Ore ', v_l->>'time', ' · ', v_l->>'venue', ' · Squadre in campo!'),
      concat('/?sport=', v_match.sport_id, '&match=', v_match.id),
      array[v_match.home_team_id, v_match.away_team_id],
      concat('⏰ Tra 10 minuti: ', v_l->>'teams', chr(10),
        'Ore ', v_l->>'time', ' · ', v_l->>'venue', ' · ', v_l->>'sport', chr(10), 'Squadre in campo!')
    )
    on conflict (event_key) do nothing;
    if found then v_count := v_count + 1; end if;
  end loop;
  -- Rinvio automatico: una partita mai iniziata un'ora dopo la fine prevista
  -- diventa "Rinviata" (e parte la notifica). L'annullamento resta manuale.
  update public.matches m
  set operational_status = 'postponed'
  where m.scheduled_end < now() - interval '1 hour'
    and m.scheduled_end > now() - interval '1 day'
    and not coalesce(m.is_finished, false)
    and m.started_at is null
    and coalesce(m.status, 'scheduled') not in ('live', 'cancelled', 'finished')
    and coalesce(m.operational_status, '') not in ('postponed', 'cancelled');
  return v_count;
end;
$$;

revoke all on function private.itsos_queue_match_reminders() from public;

select cron.unschedule(jobid) from cron.job where jobname = 'itsos-match-reminders';
select cron.schedule('itsos-match-reminders', '* * * * *', 'select private.itsos_queue_match_reminders();');

-- ---------------------------------------------------------------------------
-- Avvisi nella pagina della classe: stessa regola anti-raffica
create or replace function public.notify_class_schedule_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_invites uuid[];
  v_notice bigint;
  v_title text;
  v_body text;
  v_team_a text;
  v_team_b text;
  v_when text;
  v_cancelled boolean;
begin
  v_cancelled := new.operational_status in ('cancelled', 'postponed') or new.status = 'cancelled';

  if tg_op = 'UPDATE' then
    if v_cancelled then
      if (new.operational_status is not distinct from old.operational_status)
         and (new.status is not distinct from old.status) then
        return new;
      end if;
    elsif not private.itsos_schedule_change_is_relevant(old, new) then
      return new;
    end if;
  end if;

  select array_agg(distinct r.invite_id) into v_invites
  from public.class_registrations r
  join public.class_invites i on i.id = r.invite_id
  where r.sport_id = new.sport_id
    and r.status = 'approved'
    and i.is_active = true
    and (i.expires_at is null or i.expires_at > now())
    and r.team_id in (new.home_team_id, new.away_team_id);
  if coalesce(array_length(v_invites, 1), 0) = 0 then return new; end if;

  select name into v_team_a from public.teams where id = new.home_team_id;
  select name into v_team_b from public.teams where id = new.away_team_id;
  v_when := case when new.scheduled_start is null then 'orario da definire'
    else to_char(new.scheduled_start at time zone 'Europe/Rome', 'DD/MM/YYYY HH24:MI') end;

  if v_cancelled then
    v_title := case when new.operational_status = 'postponed' then 'Partita rinviata' else 'Partita annullata' end;
    v_body := 'La partita ' || coalesce(v_team_a, 'Squadra A') || ' - ' || coalesce(v_team_b, 'Squadra B') ||
      case when new.operational_status = 'postponed' then ' è rinviata. Il nuovo orario sarà comunicato.' else ' è annullata.' end;
  elsif tg_op = 'INSERT' then
    v_title := 'Nuova partita in calendario';
    v_body := coalesce(v_team_a, 'Squadra A') || ' - ' || coalesce(v_team_b, 'Squadra B') ||
      ': ' || v_when || '. Controllare campo e aggiornamenti sul calendario ufficiale.';
  else
    v_title := 'Variazione calendario';
    v_body := 'La partita ' || coalesce(v_team_a, 'Squadra A') || ' - ' || coalesce(v_team_b, 'Squadra B') ||
      ' è stata aggiornata. Nuovo orario: ' || v_when || '. Consultare il calendario ufficiale.';
  end if;

  insert into public.class_notices(sport_id, title, body, published_to_team)
  values (new.sport_id, v_title, v_body, true) returning id into v_notice;
  insert into public.class_notice_recipients(notice_id, invite_id)
  select v_notice, unnest(v_invites);
  return new;
end
$$;

-- ---------------------------------------------------------------------------
-- Ritardi: le partite successive della stessa palestra si spostano in avanti
-- solo se una partita viene chiusa più di 10 minuti dopo la fine prevista
-- (prima bastava 1 minuto, cioè quasi sempre per via delle firme dei capitani).
create or replace function public.trigger_late_finish_autoshift()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(old.is_finished, false) = false
    and coalesce(new.is_finished, false) = true
    and new.finished_at is not null
    and new.scheduled_end is not null
    and new.finished_at > new.scheduled_end + interval '10 minutes' then
    begin
      perform public.apply_late_finish_autoshift(
        new.id,
        'Slittamento automatico dopo chiusura live in ritardo',
        10,
        180
      );
    exception
      when others then
        begin
          insert into public.audit_log (entity_type, entity_id, action, actor_id, actor_label, reason, after_data)
          values ('match', new.id, 'late_finish_autoshift_failed', auth.uid(), 'Sistema', sqlerrm,
                  jsonb_build_object('match_id', new.id));
        exception
          when others then null;
        end;
    end;
  end if;
  return new;
end;
$$;

-- Controllo finale: deve mostrare il job "itsos-match-reminders"
select jobname, schedule, active from cron.job order by jobname;
