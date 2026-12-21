-- 078: maiuscola anche dopo l'apostrofo ("d'angelo" -> "D'Angelo").
-- Con la lingua del database di produzione (en_US.UTF-8) initcap() non considera
-- l'apostrofo un separatore e salvava "D'angelo". Ora la maiuscola si mette a mano
-- dopo inizio, spazio, apostrofo e trattino, come fa la pagina (js/person-name.js).
-- Da incollare nel SQL Editor di Supabase. Si può rieseguire.

create or replace function private.itsos_name_part_clean(p_part text)
returns text language plpgsql immutable set search_path='' as $$
declare
  v text := lower(btrim(regexp_replace(translate(coalesce(p_part,''), '’`´', ''''''''), '\s+', ' ', 'g')));
  v_out text := '';
  v_ch text;
  v_up boolean := true;
  i integer;
begin
  for i in 1 .. char_length(v) loop
    v_ch := substr(v, i, 1);
    v_out := v_out || case when v_up then upper(v_ch) else v_ch end;
    v_up := v_ch in (' ', '''', '-');
  end loop;
  return v_out;
end $$;
revoke all on function private.itsos_name_part_clean(text) from public, anon, authenticated;
