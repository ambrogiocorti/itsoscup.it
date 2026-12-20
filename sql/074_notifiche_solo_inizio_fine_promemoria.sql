-- 074 · Notifiche automatiche: solo inizio, fine e promemoria
--
-- Da incollare in Supabase > SQL Editor. Si può rilanciare senza problemi:
-- NON rimette i valori iniziali se le scelte sono già state salvate dal pannello.
--
-- Cosa cambia (app e canale Telegram):
--   ACCESE   · "Si parte!"        (la partita è iniziata)
--            · "Finale"           (la partita è finita, con il risultato)
--            · "Tra 10 minuti"    (promemoria prima dell'orario)
--   SPENTE   · "GOL!" / punto     (a ogni punto o gol)
--            · "Nuovo orario"     (spostamento di orario o palestra)
--            · "Annullata"        (partita annullata)
-- Ognuna si accende o si spegne SOLO dal pannello admin:
-- Comunicazioni > Notifiche automatiche (solo Super Admin).
--
-- Come funziona il blocco: ogni notifica automatica passa dalla tabella
-- itsos_push_events. Un controllo prima del salvataggio scarta le notifiche
-- dei tipi spenti, quindi non partono né sull'app né su Telegram, qualunque
-- parte del sistema le abbia create.
-- Gli avvisi scritti a mano (Notifiche pubbliche, messaggi al canale) non
-- sono toccati: li manda l'admin quando vuole.

-- ---------------------------------------------------------------------------
-- Impostazioni (tabella privata: non si legge né si scrive direttamente dal sito)
create table if not exists private.itsos_push_settings (
  id integer primary key default 1 check (id = 1),
  kinds jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
revoke all on private.itsos_push_settings from public, anon, authenticated;

insert into private.itsos_push_settings (id, kinds)
values (1, '{"live": true, "result": true, "reminder": true, "score": false, "schedule": false, "cancelled": false}'::jsonb)
on conflict (id) do nothing;

-- Tipo di una notifica automatica dalla sua chiave: "match-12-live" -> "live".
-- Le notifiche che non sono di una partita (avvisi pubblici, Telegram) -> null.
create or replace function private.itsos_push_kind(p_event_key text)
returns text language sql immutable set search_path = '' as $$
  select substring(coalesce(p_event_key, '') from '^match-[0-9]+-([a-z_]+)');
$$;

create or replace function private.itsos_push_kind_enabled(p_kind text)
returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when p_kind is null then true
    else coalesce((select (s.kinds ->> p_kind)::boolean from private.itsos_push_settings s where s.id = 1), false)
  end;
$$;

-- ---------------------------------------------------------------------------
-- Il blocco: le notifiche dei tipi spenti non vengono neanche salvate.
create or replace function private.itsos_push_events_filter()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not private.itsos_push_kind_enabled(private.itsos_push_kind(new.event_key)) then
    return null;
  end if;
  return new;
end;
$$;

drop trigger if exists itsos_push_events_filter on public.itsos_push_events;
create trigger itsos_push_events_filter
  before insert on public.itsos_push_events
  for each row execute function private.itsos_push_events_filter();

-- ---------------------------------------------------------------------------
-- Pannello admin
create or replace function public.get_push_notification_settings()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce(public.current_admin_role(), '') <> 'super_admin' then
    raise exception 'Solo un Super Admin può vedere queste impostazioni.';
  end if;
  return (select s.kinds from private.itsos_push_settings s where s.id = 1);
end;
$$;

create or replace function public.set_push_notification_settings(p_kinds jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_kinds jsonb;
begin
  if coalesce(public.current_admin_role(), '') <> 'super_admin' then
    raise exception 'Solo un Super Admin può cambiare le notifiche.';
  end if;
  -- Solo i sei tipi conosciuti; un tipo mancante resta com'era.
  select jsonb_object_agg(k, coalesce((p_kinds ->> k)::boolean, (s.kinds ->> k)::boolean, false))
  into v_kinds
  from private.itsos_push_settings s,
       unnest(array['live', 'result', 'reminder', 'score', 'schedule', 'cancelled']) k
  where s.id = 1;

  update private.itsos_push_settings
  set kinds = v_kinds, updated_at = now(), updated_by = auth.uid()
  where id = 1;

  -- Notifiche di un tipo appena spento ancora in coda: non partono più.
  update public.itsos_push_events e
  set delivered_at = now(),
      telegram_sent_at = coalesce(e.telegram_sent_at, now()),
      telegram_error = coalesce(e.telegram_error, 'Tipo di notifica disattivato')
  where e.delivered_at is null
    and not private.itsos_push_kind_enabled(private.itsos_push_kind(e.event_key));

  return v_kinds;
end;
$$;

revoke all on function public.get_push_notification_settings() from public, anon;
revoke all on function public.set_push_notification_settings(jsonb) from public, anon;
grant execute on function public.get_push_notification_settings() to authenticated;
grant execute on function public.set_push_notification_settings(jsonb) to authenticated;

-- Svuota la coda dei tipi spenti anche al primo lancio.
update public.itsos_push_events e
set delivered_at = now(),
    telegram_sent_at = coalesce(e.telegram_sent_at, now()),
    telegram_error = coalesce(e.telegram_error, 'Tipo di notifica disattivato')
where e.delivered_at is null
  and not private.itsos_push_kind_enabled(private.itsos_push_kind(e.event_key));

-- Controllo finale: deve mostrare live, result, reminder = true e gli altri = false.
select kinds from private.itsos_push_settings;
