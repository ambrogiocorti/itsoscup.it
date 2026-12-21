# Installare la piattaforma per un nuovo cliente

Ogni cliente (scuola o organizzatore) ha **una copia separata**: un proprio progetto Supabase
e un proprio sito. I dati di clienti diversi non stanno mai nello stesso database.

## Prima volta in assoluto: esportare lo schema

Il repository non contiene le migrazioni 001-039, 041 e 047, quindi i file in `sql/` da soli
non creano le tabelle principali. Va fatto una volta sola, dal database di produzione:

1. Installa la [Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started) e avvia Docker.
2. In Supabase apri il progetto di produzione > **Project Settings > Database > Connection string**
   e copia l'URI del *Session pooler* (con la password del database).
3. Lancia:
   ```bash
   SUPABASE_DB_URL='postgresql://...' bash scripts/export-schema.sh
   ```
4. Controlla `sql/000_schema_baseline.sql` (solo struttura, nessun dato) e fai commit.

Da quel momento un nuovo progetto si crea con `000_schema_baseline.sql` + le migrazioni successive.

## Passi per ogni nuovo cliente

### 1. Database (Supabase)
1. Crea un nuovo progetto Supabase **in una regione UE** (es. Frankfurt o Ireland).
2. SQL Editor: esegui `sql/000_schema_baseline.sql`, poi le migrazioni con numero più alto di quelle già incluse.
   **Non** caricare `002_seed_demo_tornei.sql` o altri dati di prova.
3. Authentication > Sign In / Providers: **disattiva "Allow new users to sign up"**. Gli account si creano solo dalla dashboard.
4. Edge Functions: pubblica le funzioni.
   ```bash
   supabase link --project-ref <ref-del-cliente>
   supabase functions deploy manage-admin-user
   supabase secrets set SITE_ORIGINS=https://<dominio-del-cliente>
   # facoltative:
   supabase functions deploy itsos-push-register itsos-push-deliver
   supabase functions deploy send-telegram-match send-telegram-team itsos-telegram-channel-hook
   supabase secrets set TELEGRAM_BOT_TOKEN=... TELEGRAM_CHAT_ID=... PUBLIC_SITE_URL=https://<dominio>
   ```
5. Primo Super Admin: Authentication > Users > *Add user* (email e password), poi in SQL Editor:
   ```sql
   insert into public.admins (id, nome, email, ruolo)
   select id, 'Nome Cognome', email, 'super_admin' from auth.users where email = 'email@scuola.it';
   ```
   Gli altri utenti li crea il Super Admin dalla dashboard (Impostazioni > Utenti).

### 2. Sito
1. Crea una copia del repository per il cliente (repository privato o ramo dedicato).
2. Copia `site.config.json` in un nuovo file, ad esempio `clienti/liceo-rossi.json`, e compila:
   - `name`, `nameStart`, `nameEnd` (il logo scritto in due colori, es. "Torneo" + "Rossi"),
     `siteLabel`, `nameSpaced`;
   - `domain`, `contactEmail` (contatto generale), `privacyEmail` (richieste privacy), `telegramUrl`;
   - `supabaseUrl` e `supabaseAnonKey` (Project Settings > API, chiave **anon/publishable**, mai la service role);
   - `assetsDir`: cartella con `favicon.svg`, `favicon.ico`, `apple-touch-icon.png` e `icons/` del cliente;
   - `organizer`, `provider`, `hosting.databaseRegion`: servono alle pagine privacy e termini.
3. Lancia:
   ```bash
   node scripts/configure-site.mjs clienti/liceo-rossi.json
   npm test
   ```
   Lo script cambia nome, logo, dominio, contatti, Telegram e Supabase in tutte le pagine,
   rigenera `privacy.html` e `termini.html` e scrive il dominio in `CNAME`.
   Alla fine elenca i dati legali ancora da compilare: **non andare online finché la lista non è vuota.**
4. Pubblica il sito (GitHub Pages o altro hosting statico) sul dominio del cliente.

### 3. Documenti prima dell'uso
- Contratto di servizio + nomina a responsabile del trattamento: `docs/legale/contratto-responsabile-trattamento.md`.
- Controlla con la scuola le impostazioni privacy (nomi abbreviati è il valore predefinito).
- Vedi `docs/legale/README.md` per l'elenco completo.

## Controlli finali
- Da una finestra anonima, la home mostra i nomi degli studenti abbreviati.
- `node scripts/configure-site.mjs --check` non segnala problemi.
- Login del Super Admin, creazione di un secondo utente dalla dashboard, partita di prova e referto.
