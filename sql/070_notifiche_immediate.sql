-- 070: notifiche immediate.
-- Prima le notifiche (app e Telegram) partivano solo con il giro automatico
-- di ogni minuto, quindi "Si parte!" poteva arrivare fino a 60 secondi dopo
-- lo Start, spesso insieme al primo punto.
-- Ora, appena viene creata una notifica, il database chiama subito la funzione
-- che la invia. Il giro di ogni minuto resta come rete di sicurezza.
-- Si può rieseguire senza problemi.

create or replace function private.itsos_kick_push_delivery()
returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_secret text;
begin
  select decrypted_secret into v_secret
  from vault.decrypted_secrets where name = 'tornei_cron_secret' limit 1;
  if v_secret is null then return null; end if;
  -- pg_net invia la richiesta dopo il salvataggio, senza rallentare il live.
  perform net.http_post(
    url := 'https://nalxfsbjeinptjflvndp.supabase.co/functions/v1/itsos-push-deliver',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-itsos-cron', v_secret),
    body := '{}'::jsonb,
    timeout_milliseconds := 25000
  );
  return null;
exception when others then
  -- Se la chiamata non parte, ci pensa il giro di ogni minuto.
  return null;
end;
$$;

drop trigger if exists itsos_kick_push_delivery on public.itsos_push_events;
create trigger itsos_kick_push_delivery
  after insert on public.itsos_push_events
  for each statement execute function private.itsos_kick_push_delivery();

-- Controllo finale: deve mostrare una riga "itsos_kick_push_delivery".
select tgname from pg_trigger where tgname = 'itsos_kick_push_delivery';
