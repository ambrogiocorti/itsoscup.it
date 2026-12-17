-- 071: account di palestra.
-- Un account "Gestione gare" (match_manager) può avere una palestra assegnata:
-- vede nel Calendario e nella Procedura guidata solo le partite di quella palestra
-- e può aprire il live, segnare punti e chiudere solo quelle.
-- Il blocco vale anche nel database (trigger già esistenti su matches, statistiche,
-- firme ed eventi live), non solo nel sito.
-- Si può rieseguire senza problemi.

alter table public.admins
  add column if not exists assigned_venue_id bigint references public.venues(id) on delete set null;

-- Un account può operare su una partita se è Super Admin, se è stato assegnato
-- alla partita, oppure se la partita è nella sua palestra.
create or replace function private.itsos_can_operate_match(p_match_id bigint)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select a.ruolo = 'super_admin' from public.admins a where a.id = (select auth.uid())),
    false
  ) or exists (
    select 1 from public.match_staff_assignments staff
    join public.admins a on a.id = staff.admin_id
    where staff.match_id = p_match_id and staff.admin_id = (select auth.uid())
      and staff.role in ('scorekeeper', 'supervisor') and a.ruolo in ('match_manager', 'super_admin')
  ) or exists (
    select 1 from public.matches m
    join public.admins a on a.id = (select auth.uid())
    where m.id = p_match_id
      and a.ruolo = 'match_manager'
      and a.assigned_venue_id is not null
      and m.venue_id = a.assigned_venue_id
  );
$$;

-- Solo il Super Admin assegna la palestra a un account.
create or replace function public.set_admin_venue(p_admin_id uuid, p_venue_id bigint)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if (select a.ruolo from public.admins a where a.id = (select auth.uid())) is distinct from 'super_admin' then
    raise exception 'Solo un Super Admin può assegnare la palestra.';
  end if;
  if p_venue_id is not null and not exists (select 1 from public.venues v where v.id = p_venue_id) then
    raise exception 'Palestra non trovata.';
  end if;
  update public.admins set assigned_venue_id = p_venue_id, updated_at = now() where id = p_admin_id;
  if not found then raise exception 'Account non trovato.'; end if;
end;
$$;
revoke all on function public.set_admin_venue(uuid, bigint) from public, anon;
grant execute on function public.set_admin_venue(uuid, bigint) to authenticated;

-- Assegna i due account creati il 17 dicembre.
update public.admins a set assigned_venue_id = v.id
from public.venues v
where a.email = 'palestra.a@itsoscup.it' and v.name = 'Palestra A';
update public.admins a set assigned_venue_id = v.id
from public.venues v
where a.email = 'palestra.b@itsoscup.it' and v.name = 'Palestra B';

-- Controllo finale: Palestra A -> Palestra A, Palestra B -> Palestra B.
select a.nome, a.email, a.ruolo, v.name as palestra
from public.admins a left join public.venues v on v.id = a.assigned_venue_id
order by a.nome;
