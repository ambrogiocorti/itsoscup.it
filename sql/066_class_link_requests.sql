-- ITSOSCup | Richiesta del link di classe da parte del rappresentante.
-- Il rappresentante sceglie la propria classe e indica nome e cognome: il link
-- (codice del portale classe) viene mostrato subito; ogni richiesta resta registrata.
-- Una classe puo essere collegata a piu squadre (es. femminile e squadra mista maschile).
-- Inoltre: l'approvazione di una rosa riempie la squadra gia esistente nel calendario
-- invece di crearne una nuova.
begin;

create table if not exists public.class_team_links (
  class_key text not null check (class_key ~ '^[1-5][A-Z] [A-Z]{2,5}$'),
  invite_id uuid not null references public.class_invites(id) on delete cascade,
  primary key (class_key, invite_id)
);
create index if not exists class_team_links_invite_idx on public.class_team_links(invite_id);

create table if not exists public.class_link_requests (
  id bigserial primary key,
  token text not null unique default encode(extensions.gen_random_bytes(24),'hex'),
  class_key text not null,
  requester_name text not null check (char_length(btrim(requester_name)) between 3 and 80),
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references public.admins(id) on delete set null
);
create index if not exists class_link_requests_status_idx on public.class_link_requests(status, created_at desc);
create index if not exists class_link_requests_class_idx on public.class_link_requests(class_key, status);

alter table public.class_team_links enable row level security;
alter table public.class_link_requests enable row level security;

drop policy if exists class_team_links_admin on public.class_team_links;
create policy class_team_links_admin on public.class_team_links for all to authenticated
  using (public.current_admin_role() in ('super_admin','match_manager'))
  with check (public.current_admin_role() in ('super_admin','match_manager'));
drop policy if exists class_link_requests_admin on public.class_link_requests;
create policy class_link_requests_admin on public.class_link_requests for select to authenticated
  using (public.current_admin_role() in ('super_admin','match_manager'));

-- Elenco pubblico delle classi che partecipano (solo le sigle, nessun codice).
create or replace function public.class_link_options()
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(distinct l.class_key order by l.class_key),'[]'::jsonb)
  from public.class_team_links l
  join public.class_invites i on i.id=l.invite_id and i.is_active;
$$;

-- Il rappresentante invia la richiesta e riceve un token personale per seguirla.
create or replace function public.request_class_link(p_class_key text, p_name text)
returns text language plpgsql security definer set search_path='' as $$
declare v_key text := upper(btrim(coalesce(p_class_key,'')));
        v_name text := btrim(regexp_replace(coalesce(p_name,''),'\s+',' ','g'));
        v_token text;
begin
  if not exists(select 1 from public.class_team_links l join public.class_invites i on i.id=l.invite_id and i.is_active
                where l.class_key=v_key) then
    raise exception 'Classe non trovata tra le squadre dei tornei';
  end if;
  if char_length(v_name) not between 3 and 80 or v_name !~ '\s' then
    raise exception 'Scrivi nome e cognome';
  end if;
  if (select count(*) from public.class_link_requests where class_key=v_key and created_at>now()-interval '1 hour') >= 20 then
    raise exception 'Troppe richieste per questa classe: riprova tra un''ora';
  end if;
  -- Nessuna approvazione: il link e subito disponibile, la richiesta resta registrata
  -- (nome del richiedente e orario) e l'admin puo rigenerare il codice in caso di abuso.
  insert into public.class_link_requests(class_key,requester_name,status,decided_at) values (v_key,v_name,'approved',now())
  returning token into v_token;
  return v_token;
end $$;

-- Stato della richiesta: i link compaiono solo se approvata.
create or replace function public.class_link_status(p_token text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_req public.class_link_requests%rowtype; v_links jsonb := '[]'::jsonb;
begin
  select * into v_req from public.class_link_requests where token=lower(btrim(coalesce(p_token,'')));
  if not found then raise exception 'Richiesta non trovata'; end if;
  if v_req.status='approved' then
    select coalesce(jsonb_agg(jsonb_build_object('sport',s.name,'team',i.class_name,'code',i.access_code)
                    order by s.name, i.class_name),'[]'::jsonb)
      into v_links
    from public.class_team_links l
    join public.class_invites i on i.id=l.invite_id and i.is_active
    join public.sports s on s.id=i.sport_id
    where l.class_key=v_req.class_key;
  end if;
  return jsonb_build_object('class_key',v_req.class_key,'status',v_req.status,
    'requester_name',v_req.requester_name,'created_at',v_req.created_at,'links',v_links);
end $$;

create or replace function public.decide_class_link_request(p_request_id bigint, p_approve boolean)
returns text language plpgsql security definer set search_path='' as $$
declare v_status text;
begin
  if public.current_admin_role() not in ('super_admin','match_manager') then
    raise exception 'Accesso non autorizzato';
  end if;
  update public.class_link_requests
     set status=case when p_approve then 'approved' else 'rejected' end,
         decided_at=now(), decided_by=auth.uid()
   where id=p_request_id
  returning status into v_status;
  if v_status is null then raise exception 'Richiesta non trovata'; end if;
  return v_status;
end $$;

-- Approvazione rosa: se la squadra esiste gia (calendario caricato prima delle iscrizioni)
-- i giocatori vengono aggiunti a quella squadra invece di crearne un duplicato.
create or replace function public.decide_class_registration(p_registration_id bigint, p_approve boolean, p_reason text default null)
returns bigint language plpgsql security definer set search_path='' as $$
declare v_row public.class_registrations%rowtype; v_team_id bigint;
begin
 if public.current_admin_role() not in ('super_admin','match_manager')
 then raise exception 'Accesso non autorizzato'; end if;
 select * into v_row from public.class_registrations where id=p_registration_id for update;
 if not found or v_row.status<>'pending' then raise exception 'Iscrizione non in attesa'; end if;
 if p_approve then
   select id into v_team_id from public.teams
    where sport_id=v_row.sport_id and lower(btrim(name))=lower(btrim(v_row.class_name))
    order by id limit 1;
   if v_team_id is null then
     insert into public.teams(sport_id,name) values(v_row.sport_id,v_row.class_name) returning id into v_team_id;
   elsif exists(select 1 from public.players where team_id=v_team_id) then
     raise exception 'La squadra ha gia dei giocatori: evitare duplicati';
   end if;
   insert into public.players(team_id,full_name,is_captain)
     select v_team_id, value #>> '{}',lower(value #>> '{}')=lower(v_row.captain_name)
     from jsonb_array_elements(v_row.roster);
 else v_team_id := null; end if;
 update public.class_registrations
 set status=case when p_approve then 'approved' else 'rejected' end,
     team_id=v_team_id,decided_by=auth.uid(),decided_at=now(),
     decision_note=nullif(left(btrim(coalesce(p_reason,'')),500),'')
 where id=p_registration_id;
 return v_team_id;
end $$;

revoke all on function public.class_link_options() from public;
revoke all on function public.request_class_link(text,text) from public;
revoke all on function public.class_link_status(text) from public;
revoke all on function public.decide_class_link_request(bigint,boolean) from public, anon;
revoke all on function public.decide_class_registration(bigint,boolean,text) from public, anon;
grant execute on function public.class_link_options() to anon, authenticated;
grant execute on function public.request_class_link(text,text) to anon, authenticated;
grant execute on function public.class_link_status(text) to anon, authenticated;
grant execute on function public.decide_class_link_request(bigint,boolean) to authenticated;
grant execute on function public.decide_class_registration(bigint,boolean,text) to authenticated;
commit;
