-- 072: l'impostazione "Nome studenti" delle Impostazioni Superadmin vale davvero per tutti i tornei.
-- Prima: i tornei creati dopo l'ultimo salvataggio non avevano una riga in sport_config,
-- quindi il sito pubblico usava sempre "abbreviato" anche se nelle impostazioni c'era altro.
-- Ora: se il torneo non ha una sua impostazione privacy, vale quella generale.

create or replace function public.effective_privacy_settings(p_sport_id bigint)
returns jsonb
language sql
stable
security definer
set search_path to ''
as $$
  select coalesce(
    (select sc.privacy_settings from public.sport_config sc
      where sc.sport_id = p_sport_id
        and sc.privacy_settings is not null
        and sc.privacy_settings <> '{}'::jsonb
      limit 1),
    (select ps.value from public.platform_settings ps
      where ps.key = 'global_privacy_settings'
      limit 1),
    '{}'::jsonb
  );
$$;

revoke all on function public.effective_privacy_settings(bigint) from public;
grant execute on function public.effective_privacy_settings(bigint) to anon, authenticated;

create or replace function public.public_player_display_name(p_full_name text, p_team_id bigint)
returns text
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_mode text;
  v_parts text[];
  v_out text;
  i integer;
begin
  begin
    select public.effective_privacy_settings(t.sport_id) ->> 'player_name'
      into v_mode
      from public.teams t
     where t.id = p_team_id;
  exception when others then
    v_mode := 'abbreviated';
  end;

  if v_mode is null or v_mode not in ('full', 'abbreviated', 'hidden') then
    v_mode := 'abbreviated';
  end if;

  if btrim(coalesce(p_full_name, '')) = '' or v_mode = 'hidden' then
    return 'Studente';
  end if;
  if v_mode = 'full' then
    return btrim(p_full_name);
  end if;

  v_parts := regexp_split_to_array(btrim(p_full_name), '\s+');
  if array_length(v_parts, 1) = 1 then
    return left(v_parts[1], 1) || '.';
  end if;
  v_out := v_parts[1];
  for i in 2 .. array_length(v_parts, 1) loop
    v_out := v_out || ' ' || left(v_parts[i], 1) || '.';
  end loop;
  return v_out;
end;
$function$;

-- Controllo: impostazione effettiva per ogni torneo.
select s.id, s.name, public.effective_privacy_settings(s.id) ->> 'player_name' as nome_studenti
  from public.sports s
 order by s.id;
