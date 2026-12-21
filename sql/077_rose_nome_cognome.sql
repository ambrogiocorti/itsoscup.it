-- 077: rose dal link della classe con NOME e COGNOME separati e controllati.
--
-- Prima il link accettava qualsiasi riga di 2-100 caratteri ("asdf", "Pippo", "xx 123").
-- Ora ogni componente arriva come {"nome": "...", "cognome": "..."} e il database applica
-- le stesse regole della pagina (js/person-name.js), così non si aggirano dal browser:
--   * solo lettere (anche accentate), spazio, apostrofo e trattino; 2-30 caratteri per parte
--   * almeno una vocale, niente lettera ripetuta 3 volte, niente 6 consonanti di fila
--   * niente sequenze di tastiera (qwert, asdfg, zxcvb...), parole di prova e volgarità
-- Il nome salvato resta "Nome Cognome" con le iniziali maiuscole (es. "Maria Chiara D'Angelo").
-- Le righe di testo inviate dalla pagina vecchia sono ancora accettate se superano gli stessi
-- controlli (prima parola = nome, resto = cognome), così non si rompe nulla durante l'aggiornamento.
-- Da incollare nel SQL Editor di Supabase PRIMA del merge. Si può rieseguire.

create or replace function private.itsos_name_part_problem(p_part text, p_label text)
returns text language plpgsql immutable set search_path='' as $$
declare
  v text := btrim(regexp_replace(translate(coalesce(p_part,''), '’`´', ''''''''), '\s+', ' ', 'g'));
  v_plain text;
  v_letters text;
  v_row text;
  i integer;
  v_blocked text[] := array['test','prova','asd','boh','bho','nessuno','anonimo','sconosciuto','ignoto',
    'nome','cognome','giocatore','giocatrice','studente','studentessa','alunno','alunna','classe',
    'pippo','pluto','paperino','topolino','minnie','xxx','lol','ahah','ahahah',
    'cazzo','cazzone','cazzi','minchia','merda','stronzo','stronza','puttana','culo','figa','fica',
    'coglione','vaffanculo','porco','dio','frocio','ricchione',
    'mongolo','ritardato','pene','tette','suca','bastardo','deficiente','idiota','scemo',
    'cretino','zoccola','sborra'];
  v_pieces text[] := array['minchi','vaffancul','porcodi','puttan','stronz','coglion','sborr'];
begin
  if v = '' then return 'manca ' || p_label; end if;
  if char_length(v) < 2 then return p_label || ' è troppo corto'; end if;
  if char_length(v) > 30 then return p_label || ' è troppo lungo'; end if;
  if v ~ '[0-9]' then return p_label || ' contiene numeri'; end if;
  if v !~ '^[A-Za-zÀ-ÖØ-öø-ÿ]+([ ''-][A-Za-zÀ-ÖØ-öø-ÿ]+)*$' then
    return p_label || ' contiene simboli non ammessi (solo lettere, spazio, apostrofo e trattino)';
  end if;
  v_plain := lower(translate(v, 'ÀÁÂÃÄÅàáâãäåÈÉÊËèéêëÌÍÎÏìíîïÒÓÔÕÖòóôõöÙÚÛÜùúûüÝýÿÑñÇç',
                                'AAAAAAaaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuYyyNnCc'));
  if v_plain !~ '[aeiouy]' then return p_label || ' non sembra un nome vero (nessuna vocale)'; end if;
  if v_plain ~ '(.)\1\1' then return p_label || ' ha la stessa lettera ripetuta troppe volte'; end if;
  if v_plain ~ '[bcdfghjklmnpqrstvwxz]{6}' then return p_label || ' non sembra un nome vero'; end if;
  v_letters := regexp_replace(v_plain, '[^a-z]', '', 'g');
  foreach v_row in array array['qwertyuiop','asdfghjkl','zxcvbnm'] loop
    for i in 1 .. char_length(v_row) - 4 loop
      if position(substr(v_row, i, 5) in v_letters) > 0 then
        return p_label || ' sembra una sequenza di tasti a caso';
      end if;
    end loop;
  end loop;
  if exists(select 1 from regexp_split_to_table(v_plain, '[ ''-]') w where w = any(v_blocked))
     or exists(select 1 from unnest(v_pieces) x where position(x in v_letters) > 0) then
    return p_label || ' non è accettabile';
  end if;
  return null;
end $$;
revoke all on function private.itsos_name_part_problem(text, text) from public, anon, authenticated;

-- "mARIO" -> "Mario", "d'angelo" -> "D'Angelo" (initcap tratta apostrofo e trattino come separatori).
create or replace function private.itsos_name_part_clean(p_part text)
returns text language sql immutable set search_path='' as $$
  select initcap(btrim(regexp_replace(translate(coalesce(p_part,''), '’`´', ''''''''), '\s+', ' ', 'g')));
$$;
revoke all on function private.itsos_name_part_clean(text) from public, anon, authenticated;

create or replace function public.submit_class_registration(p_code text, p_roster jsonb, p_captain text, p_class_key text default null)
returns text language plpgsql security definer set search_path='' as $$
declare
 v_inv public.class_invites%rowtype;
 v_names text[] := '{}';
 v_captain text := btrim(coalesce(p_captain,''));
 v_n integer;
 v_key text;
 v_dup text;
 v_existing public.class_registrations%rowtype;
 v_item jsonb;
 v_first text;
 v_last text;
 v_problem text;
 v_row integer := 0;
begin
 select * into v_inv from public.class_invites
 where access_code = lower(btrim(coalesce(p_code,''))) and is_active
 and (expires_at is null or expires_at>now()) for update;
 if not found then raise exception 'Codice classe non valido o scaduto'; end if;
 v_key := private.itsos_registration_class(v_inv.id, p_class_key);
 if jsonb_typeof(p_roster) <> 'array' or jsonb_array_length(p_roster) not between 1 and 40
 then raise exception 'La squadra deve avere da 1 a 40 componenti'; end if;
 for v_item in select value from jsonb_array_elements(p_roster) loop
   v_row := v_row + 1;
   if jsonb_typeof(v_item) = 'object' then
     v_first := coalesce(v_item->>'nome',''); v_last := coalesce(v_item->>'cognome','');
   elsif jsonb_typeof(v_item) = 'string' then
     -- pagina vecchia: "Nome Cognome" su una riga
     v_first := split_part(btrim(v_item #>> '{}'), ' ', 1);
     v_last := btrim(substr(btrim(v_item #>> '{}'), char_length(v_first) + 1));
   else raise exception 'Riga %: componente non valido', v_row; end if;
   v_problem := coalesce(private.itsos_name_part_problem(v_first, 'il nome'),
                         private.itsos_name_part_problem(v_last, 'il cognome'));
   if v_problem is not null then raise exception 'Riga %: %', v_row, v_problem; end if;
   v_names := v_names || (private.itsos_name_part_clean(v_first) || ' ' || private.itsos_name_part_clean(v_last));
 end loop;
 select count(distinct lower(t)) into v_n from unnest(v_names) t;
 if v_n <> array_length(v_names,1) then raise exception 'Non sono ammessi nominativi duplicati'; end if;
 if v_key <> '' then v_captain := '';  -- squadra mista: capitano scelto il giorno della partita
 else
   if v_captain <> '' and v_captain !~ ' ' then v_captain := ''; end if;
   v_captain := private.itsos_name_part_clean(split_part(v_captain,' ',1)) || ' ' ||
                private.itsos_name_part_clean(btrim(substr(v_captain, char_length(split_part(v_captain,' ',1)) + 1)));
   if btrim(v_captain) = '' or not exists(select 1 from unnest(v_names) t where lower(t)=lower(v_captain))
   then raise exception 'Seleziona come capitano un componente della squadra'; end if;
   select t into v_captain from unnest(v_names) t where lower(t)=lower(v_captain) limit 1;
 end if;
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
