-- 080: bestemmie e nomi vietati confrontati per intero.
--
-- * Bestemmie: bloccate ovunque nel nome completo, anche spezzate tra nome e cognome
--   ("Porco Dio", "Dio Bestia", "Porca Madonna", "Claudio Cane" = "dio cane"...).
--   Per "dio cane" solo se il cognome è proprio "Cane", così Claudio Canepa resta valido.
-- * Parole volgari a cavallo tra nome e cognome: aggiunti pisell, orgasm, orgia, troiett.
-- * La lista "Nomi vietati" ora confronta il nome completo INTERO (spazi, accenti e
--   maiuscole non contano): prima bastava contenerlo, e "Claudio Cane" in lista avrebbe
--   bloccato anche "Claudio Canepa".
-- Da incollare nel SQL Editor di Supabase. Si può rieseguire.

create or replace function private.itsos_full_name_problem(p_first text, p_last text)
returns text language plpgsql stable security definer set search_path='' as $$
declare
  v_first text := private.itsos_name_key(p_first);
  v_full text := v_first || private.itsos_name_key(p_last);
  v_cut integer := char_length(v_first);
  v_piece text;
  v_pos integer;
begin
  if exists(select 1 from private.itsos_banned_names b where b.name_key = v_full) then
    return 'questo nome non è accettabile';
  end if;
  -- bestemmie, in qualsiasi punto del nome completo
  if v_full ~ '(porcodio|dioporco|diomaiale|diobestia|diomerda|diobastardo|dioboia|diolupo|diocan(e|i)$|porcamadonna|madonnaputtana|madonnatroia|madonnamaiala|madonnaladra|porcocristo|cristoporco|porcogesu|gesuporco|porcamaria|mariaputtana)' then
    return 'questo nome non è accettabile';
  end if;
  foreach v_piece in array array['masturb','pompin','sborr','minchi','cazzo','puttan','vaffanc',
                                 'coglion','stronz','inculat','scopat','pisell','orgasm','orgia','troiett'] loop
    v_pos := position(v_piece in v_full);
    while v_pos > 0 loop
      if v_pos <= v_cut and v_pos + char_length(v_piece) - 1 > v_cut then
        return 'questo nome non è accettabile';
      end if;
      v_pos := case when position(v_piece in substr(v_full, v_pos + 1)) > 0
                    then v_pos + position(v_piece in substr(v_full, v_pos + 1)) else 0 end;
    end loop;
  end loop;
  return null;
end $$;
revoke all on function private.itsos_full_name_problem(text, text) from public, anon, authenticated;
