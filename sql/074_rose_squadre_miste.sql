-- ITSOSCup | Squadre miste: ogni classe della squadra invia i propri componenti.
-- Prima: una sola proposta di rosa per squadra (class_registrations.invite_id unico),
-- quindi nelle squadre "Mix" (es. "5 Mix LC-LL-LSU") la seconda classe sovrascriveva
-- la rosa della prima, e dopo l'approvazione nessun'altra classe poteva aggiungere nomi.
-- Ora: una proposta per (squadra, classe). Le squadre di una sola classe usano class_key ''.
-- All'approvazione i giocatori si SOMMANO a quelli gia presenti nella squadra
-- (senza doppioni). Nelle squadre miste il capitano NON si sceglie dal link: lo indica
-- chi gestisce la palestra il giorno della partita (Guida, set_match_captain).
-- Idempotente: si puo eseguire piu volte.
begin;

alter table public.class_registrations add column if not exists class_key text not null default '';
alter table public.class_registrations drop constraint if exists class_registrations_invite_id_key;
drop index if exists public.class_registrations_invite_id_key;
create unique index if not exists class_registrations_invite_class_idx
  on public.class_registrations(invite_id, class_key);

-- Classi collegate a un invito (squadra). Piu di una = squadra mista.
create or replace function private.itsos_invite_classes(p_invite_id uuid)
returns text[] language sql stable security definer set search_path='' as $$
  select coalesce(array_agg(l.class_key order by l.class_key), '{}'::text[])
  from public.class_team_links l where l.invite_id = p_invite_id;
$$;
revoke all on function private.itsos_invite_classes(uuid) from public, anon, authenticated;

-- Classe da usare per la proposta: '' per le squadre di una sola classe,
-- obbligatoria e verificata per le squadre miste.
create or replace function private.itsos_registration_class(p_invite_id uuid, p_class_key text)
returns text language plpgsql stable security definer set search_path='' as $$
declare v_classes text[] := private.itsos_invite_classes(p_invite_id);
        v_key text := upper(btrim(coalesce(p_class_key, '')));
begin
  if coalesce(array_length(v_classes, 1), 0) <= 1 then return ''; end if;
  if v_key = '' then raise exception 'Squadra mista: scegli la tua classe'; end if;
  if not (v_key = any(v_classes)) then raise exception 'La classe % non fa parte di questa squadra', v_key; end if;
  return v_key;
end $$;
revoke all on function private.itsos_registration_class(uuid, text) from public, anon, authenticated;

drop function if exists public.class_portal(text);
create or replace function public.class_portal(p_code text, p_class_key text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_inv public.class_invites%rowtype; v_reg jsonb; v_notices jsonb; v_classes text[];
        v_key text; v_others jsonb;
begin
  select * into v_inv from public.class_invites
  where access_code=lower(btrim(coalesce(p_code,''))) and is_active and
  (expires_at is null or expires_at>now());
  if not found then raise exception 'Codice classe non valido o scaduto'; end if;
  v_classes := private.itsos_invite_classes(v_inv.id);
  v_key := upper(btrim(coalesce(p_class_key,'')));
  if coalesce(array_length(v_classes,1),0) <= 1 then v_key := '';
  elsif not (v_key = any(v_classes)) then v_key := null; end if;
  if v_key is not null then
    select jsonb_build_object('status',status,'roster',roster,'captain',captain_name,
        'decision_note',decision_note) into v_reg
    from public.class_registrations where invite_id=v_inv.id and class_key=v_key;
  end if;
  -- Stato delle altre classi della squadra mista (solo stato e numero di componenti).
  select coalesce(jsonb_agg(jsonb_build_object('class_key',c.k,'status',r.status,
           'count',coalesce(jsonb_array_length(r.roster),0)) order by c.k),'[]'::jsonb)
    into v_others
  from unnest(v_classes) c(k)
  left join public.class_registrations r on r.invite_id=v_inv.id and r.class_key=c.k
  where array_length(v_classes,1) > 1;
  select coalesce(jsonb_agg(jsonb_build_object('id',n.id,'title',n.title,'body',n.body,
      'created_at',n.created_at,'read_at',r.read_at) order by n.created_at desc,n.id desc),'[]'::jsonb)
  into v_notices from public.class_notice_recipients r
  join public.class_notices n on n.id=r.notice_id where r.invite_id=v_inv.id;
  return jsonb_build_object('class_name',v_inv.class_name,'sport_id',v_inv.sport_id,
    'classes',to_jsonb(v_classes),'class_key',v_key,'team_classes',v_others,
    'registration',v_reg,'notices',v_notices);
end $$;

drop function if exists public.submit_class_registration(text, jsonb, text);
create or replace function public.submit_class_registration(p_code text, p_roster jsonb, p_captain text, p_class_key text default null)
returns text language plpgsql security definer set search_path='' as $$
declare
 v_inv public.class_invites%rowtype;
 v_names text[];
 v_captain text := btrim(coalesce(p_captain,''));
 v_n integer;
 v_key text;
 v_dup text;
 v_existing public.class_registrations%rowtype;
begin
 select * into v_inv from public.class_invites
 where access_code = lower(btrim(coalesce(p_code,''))) and is_active
 and (expires_at is null or expires_at>now()) for update;
 if not found then raise exception 'Codice classe non valido o scaduto'; end if;
 v_key := private.itsos_registration_class(v_inv.id, p_class_key);
 if jsonb_typeof(p_roster) <> 'array' or jsonb_array_length(p_roster) not between 1 and 40
 then raise exception 'La squadra deve avere da 1 a 40 componenti'; end if;
 if exists(select 1 from jsonb_array_elements(p_roster) x where jsonb_typeof(x.value)<>'string'
   or char_length(btrim(x.value #>> '{}')) not between 2 and 100)
 then raise exception 'Nomi dei componenti non validi'; end if;
 select array_agg(btrim(value #>> '{}')) into v_names from jsonb_array_elements(p_roster);
 select count(distinct lower(t)) into v_n from unnest(v_names) t;
 if v_n <> array_length(v_names,1) then raise exception 'Non sono ammessi nominativi duplicati'; end if;
 if v_key <> '' then v_captain := '';  -- squadra mista: capitano scelto il giorno della partita
 elsif v_captain = '' or not exists(select 1 from unnest(v_names) t where lower(t)=lower(v_captain))
 then raise exception 'Seleziona come capitano un componente della squadra'; end if;
 -- Nella squadra mista un nome non puo comparire anche nella proposta di un'altra classe.
 select t into v_dup from unnest(v_names) t
 where exists(select 1 from public.class_registrations o, jsonb_array_elements_text(o.roster) x(n)
              where o.invite_id=v_inv.id and o.class_key<>v_key and o.status<>'rejected'
                and lower(btrim(x.n))=lower(t))
 limit 1;
 if v_dup is not null then raise exception '% e gia nella rosa di un''altra classe della squadra', v_dup; end if;
 select * into v_existing from public.class_registrations where invite_id=v_inv.id and class_key=v_key for update;
 if found and v_existing.status='approved' then raise exception 'Iscrizione gia confermata dai docenti'; end if;
 if found and v_existing.submitted_at > now()-interval '20 seconds'
 then raise exception 'Attendi qualche secondo prima di inviare nuovamente'; end if;
 insert into public.class_registrations(invite_id,class_key,sport_id,class_name,roster,captain_name)
 values (v_inv.id,v_key,v_inv.sport_id,v_inv.class_name,to_jsonb(v_names),v_captain)
 on conflict(invite_id,class_key) do update set roster=excluded.roster,captain_name=excluded.captain_name,
   submitted_at=now(),status='pending',decision_note=null,decided_by=null,decided_at=null;
 return 'pending';
end $$;

create or replace function public.decide_class_registration(p_registration_id bigint, p_approve boolean, p_reason text default null)
returns bigint language plpgsql security definer set search_path='' as $$
declare v_row public.class_registrations%rowtype; v_team_id bigint; v_has_captain boolean;
begin
 if public.current_admin_role() not in ('super_admin','match_manager')
 then raise exception 'Accesso non autorizzato'; end if;
 select * into v_row from public.class_registrations where id=p_registration_id for update;
 if not found or v_row.status<>'pending' then raise exception 'Iscrizione non in attesa'; end if;
 if p_approve then
   select id into v_team_id from public.teams
    where sport_id=v_row.sport_id and lower(btrim(name))=lower(btrim(v_row.class_name))
    order by id limit 1 for update;
   if v_team_id is null then
     insert into public.teams(sport_id,name) values(v_row.sport_id,v_row.class_name) returning id into v_team_id;
   elsif v_row.class_key='' and exists(select 1 from public.players where team_id=v_team_id) then
     raise exception 'La squadra ha gia dei giocatori: evitare duplicati';
   end if;
   -- Squadra mista: i nomi si aggiungono a quelli delle altre classi, senza doppioni;
   -- nessun capitano (si sceglie il giorno della partita).
   v_has_captain := v_row.class_key<>'' or exists(select 1 from public.players where team_id=v_team_id and is_captain);
   insert into public.players(team_id,full_name,is_captain)
     select v_team_id, btrim(value #>> '{}'),
            not v_has_captain and lower(btrim(value #>> '{}'))=lower(btrim(v_row.captain_name))
     from jsonb_array_elements(v_row.roster)
     where not exists(select 1 from public.players p where p.team_id=v_team_id
                      and lower(btrim(p.full_name))=lower(btrim(value #>> '{}')));
 else v_team_id := null; end if;
 update public.class_registrations
 set status=case when p_approve then 'approved' else 'rejected' end,
     team_id=v_team_id,decided_by=auth.uid(),decided_at=now(),
     decision_note=nullif(left(btrim(coalesce(p_reason,'')),500),'')
 where id=p_registration_id;
 return v_team_id;
end $$;

-- Aggiornata solo la clausola on conflict (il vincolo su invite_id non esiste piu).
create or replace function public.import_existing_teams_as_classes(p_sport_id bigint)
returns integer language plpgsql security definer set search_path='' as $$
declare v_added integer;
begin
  if auth.uid() is null or public.current_admin_role() <> 'super_admin' then
    raise exception 'Solo il super admin puo collegare le squadre esistenti';
  end if;
  if not exists(select 1 from public.sports where id=p_sport_id) then
    raise exception 'Torneo non trovato';
  end if;
  with distinct_teams as (
    select distinct on (lower(btrim(t.name))) t.id, t.name
    from public.teams t where t.sport_id=p_sport_id
      and char_length(btrim(t.name)) between 2 and 48
    order by lower(btrim(t.name)), t.id
  )
  insert into public.class_invites(sport_id,class_name)
  select p_sport_id,btrim(dt.name) from distinct_teams dt
  on conflict do nothing;
  get diagnostics v_added = row_count;

  with distinct_teams as (
    select distinct on (lower(btrim(t.name))) t.id, t.name
    from public.teams t where t.sport_id=p_sport_id
      and char_length(btrim(t.name)) between 2 and 48
    order by lower(btrim(t.name)),t.id
  ),
  rosters as (
    select dt.id as team_id, dt.name,
      coalesce(jsonb_agg(p.full_name order by p.id)
        filter(where p.id is not null),'[]'::jsonb) as roster,
      coalesce(max(p.full_name) filter(where p.is_captain),max(p.full_name),'Da indicare') as captain
    from distinct_teams dt
    left join public.players p on p.team_id=dt.id
    group by dt.id,dt.name
  )
  insert into public.class_registrations(invite_id,sport_id,class_name,roster,captain_name,status,team_id,decided_by,decided_at)
  select ci.id,p_sport_id,ci.class_name,r.roster,r.captain,'approved',r.team_id,auth.uid(),now()
  from rosters r join public.class_invites ci on ci.sport_id=p_sport_id
    and lower(btrim(ci.class_name))=lower(btrim(r.name))
  where not exists (select 1 from public.class_registrations cr where cr.invite_id=ci.id)
  on conflict do nothing;
  return v_added;
end $$;

-- Capitano scelto il giorno della partita (squadre miste o capitano mancante).
-- Consentito a chi puo gestire la partita: super admin o account della palestra della partita.
create or replace function public.set_match_captain(p_match_id bigint, p_team_id bigint, p_player_id bigint)
returns void language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not private.itsos_can_operate_match(p_match_id) then
    raise exception 'Accesso non autorizzato';
  end if;
  if not exists(select 1 from public.matches m where m.id=p_match_id
                and p_team_id in (m.home_team_id, m.away_team_id)) then
    raise exception 'La squadra non gioca questa partita';
  end if;
  if not exists(select 1 from public.players where id=p_player_id and team_id=p_team_id) then
    raise exception 'Giocatore non trovato nella squadra';
  end if;
  update public.players set is_captain=(id=p_player_id)
   where team_id=p_team_id and is_captain is distinct from (id=p_player_id);
end $$;
revoke all on function public.set_match_captain(bigint,bigint,bigint) from public, anon;
grant execute on function public.set_match_captain(bigint,bigint,bigint) to authenticated;

revoke all on function public.class_portal(text,text) from public;
revoke all on function public.submit_class_registration(text,jsonb,text,text) from public;
grant execute on function public.class_portal(text,text) to anon, authenticated;
grant execute on function public.submit_class_registration(text,jsonb,text,text) to anon, authenticated;
commit;
notify pgrst, 'reload schema';
