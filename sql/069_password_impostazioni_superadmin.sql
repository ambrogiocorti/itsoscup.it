-- 069: password per aprire le "Impostazioni Superadmin".
-- La password è separata da quella dell'account: serve quando l'account
-- admin viene usato da altre persone nei giorni di gara.
-- Viene salvata solo come hash (bcrypt, pgcrypto) in una tabella privata:
-- nessuno, nemmeno un admin, può leggerla dal sito.
-- Si può rieseguire senza problemi.

create table if not exists private.itsos_settings_lock (
  id integer primary key default 1 check (id = 1),
  password_hash text not null,
  updated_at timestamptz not null default now(),
  updated_by uuid
);
revoke all on private.itsos_settings_lock from public, anon, authenticated;

-- true se una password è già stata impostata.
create or replace function public.settings_lock_status()
returns boolean
language plpgsql security definer set search_path = public, extensions as $$
begin
  if coalesce(public.current_admin_role(), '') <> 'super_admin' then
    raise exception 'Solo un Super Admin può usare questa funzione.';
  end if;
  return exists (select 1 from private.itsos_settings_lock);
end;
$$;

-- true se la password è corretta (o se non è ancora stata impostata).
create or replace function public.settings_lock_verify(p_password text)
returns boolean
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_hash text;
begin
  if coalesce(public.current_admin_role(), '') <> 'super_admin' then
    raise exception 'Solo un Super Admin può usare questa funzione.';
  end if;
  select password_hash into v_hash from private.itsos_settings_lock where id = 1;
  if v_hash is null then return true; end if;
  perform pg_sleep(0.3); -- rallenta i tentativi a raffica
  return extensions.crypt(coalesce(p_password, ''), v_hash) = v_hash;
end;
$$;

-- Imposta o cambia la password. Se ne esiste già una serve quella attuale.
create or replace function public.settings_lock_set(p_current text, p_new text)
returns boolean
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_hash text;
begin
  if coalesce(public.current_admin_role(), '') <> 'super_admin' then
    raise exception 'Solo un Super Admin può usare questa funzione.';
  end if;
  if length(coalesce(p_new, '')) < 6 then
    raise exception 'La nuova password deve avere almeno 6 caratteri.';
  end if;
  select password_hash into v_hash from private.itsos_settings_lock where id = 1;
  if v_hash is not null and extensions.crypt(coalesce(p_current, ''), v_hash) <> v_hash then
    perform pg_sleep(0.3);
    raise exception 'La password attuale non è corretta.';
  end if;
  insert into private.itsos_settings_lock (id, password_hash, updated_at, updated_by)
  values (1, extensions.crypt(p_new, extensions.gen_salt('bf')), now(), auth.uid())
  on conflict (id) do update
    set password_hash = excluded.password_hash, updated_at = now(), updated_by = auth.uid();
  return true;
end;
$$;

revoke all on function public.settings_lock_status() from public, anon;
revoke all on function public.settings_lock_verify(text) from public, anon;
revoke all on function public.settings_lock_set(text, text) from public, anon;
grant execute on function public.settings_lock_status() to authenticated;
grant execute on function public.settings_lock_verify(text) to authenticated;
grant execute on function public.settings_lock_set(text, text) to authenticated;

-- Controllo finale: deve mostrare "false" (nessuna password ancora impostata).
select exists (select 1 from private.itsos_settings_lock) as password_impostata;
