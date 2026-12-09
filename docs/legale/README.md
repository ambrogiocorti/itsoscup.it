# Documenti legali

> **Tutti i testi di questa cartella e le pagine privacy.html e termini.html sono bozze.**
> Vanno fatti rivedere da un legale o dal DPO della scuola prima di usarli con un cliente.
> Non sono un parere legale.

## Cosa c'è
| Documento | Dove | Chi lo usa |
|---|---|---|
| Informativa privacy | `privacy.html` (generata da `scripts/templates/privacy.html`) | Pubblicata sul sito di ogni cliente |
| Termini d'uso | `termini.html` (generata da `scripts/templates/termini.html`) | Pubblicati sul sito di ogni cliente |
| Accordo art. 28 GDPR | `docs/legale/contratto-responsabile-trattamento.md` | Firmato con ogni scuola/organizzatore |

Le pagine si rigenerano con `node scripts/configure-site.mjs` usando i dati di `site.config.json`
(`organizer`, `provider`, `hosting`). Finché un dato manca, la pagina mostra
**[da compilare: …]** evidenziato in giallo. Non modificare a mano privacy.html e termini.html:
cambiare i modelli in `scripts/templates/` e rilanciare lo script.

## Da fare prima di vendere
1. Compilare in `site.config.json` i dati del fornitore (`provider`) e, per ogni cliente, dell'organizzatore.
2. Verificare in Supabase la regione del progetto (deve essere UE) e scriverla in `hosting.databaseRegion`.
3. Far rivedere a un legale: informativa, termini, accordo art. 28.
4. Preparare il contratto di servizio (prezzo, durata, assistenza, limiti di responsabilità): non è nel repository.
5. Con la scuola: valutare se serve una valutazione d'impatto (DPIA) per i dati di minori e le firme,
   e inserire il trattamento nel loro registro dei trattamenti.
6. Tenere un registro dei trattamenti come responsabile (art. 30.2 GDPR) con l'elenco dei clienti.
7. Preparare una procedura per le violazioni dei dati (chi avvisa chi, entro 48 ore al titolare).

## Scelte già fatte nella piattaforma
- Nomi degli studenti abbreviati di default sul sito pubblico, anche a livello di database (`sql/065`).
- Nessun cookie di profilazione e nessuna statistica di terze parti: non serve il banner cookie.
- Firme dei capitani con durata di conservazione impostabile (Impostazioni, predefinito 365 giorni).
