# Accordo per il trattamento dei dati personali (art. 28 GDPR)

> **BOZZA DA FAR RIVEDERE A UN LEGALE O AL DPO DELLA SCUOLA PRIMA DELL'USO.**
> È un modello di partenza, non un parere legale. I campi tra parentesi quadre vanno compilati.
> Per una scuola statale l'atto di nomina viene di solito predisposto dalla scuola stessa:
> in quel caso usare questo testo come elenco dei punti da verificare nel loro modello.

**Tra**

**[Nome della scuola / organizzatore]**, con sede in [indirizzo], C.F. [codice fiscale],
rappresentata da [Dirigente scolastico / legale rappresentante], di seguito **"Titolare"**,

**e**

**[Nome del fornitore]**, con sede/residenza in [indirizzo], C.F./P.IVA [numero],
di seguito **"Responsabile"**,

collegato al contratto di fornitura del servizio [nome della piattaforma] del [data] (il **"Contratto"**).

## 1. Oggetto
Il Titolare nomina il Responsabile, ai sensi dell'art. 28 del Regolamento (UE) 2016/679 ("GDPR"),
per i trattamenti necessari a fornire la piattaforma online di gestione dei tornei sportivi
scolastici descritta nel Contratto.

## 2. Descrizione del trattamento
| Voce | Contenuto |
|---|---|
| Finalità | Organizzazione dei tornei: iscrizioni, calendario, gestione partite, referti, classifiche, archivio, comunicazioni. |
| Interessati | Studenti partecipanti (anche minorenni), capitani, docenti e personale autorizzato. |
| Dati | Nome e cognome, classe, squadra, ruolo di capitano, presenze, risultati e statistiche sportive, provvedimenti disciplinari sportivi, firma elettronica dei capitani sui referti; per il personale: nome, email, ruolo, accessi e registro modifiche. |
| Dati particolari | Nessuno. Il Titolare si impegna a non inserire dati sanitari o altri dati particolari. |
| Durata | Pari alla durata del Contratto. |
| Luogo | Database ospitato da Supabase Inc. in regione UE [indicare la regione]. |

## 3. Obblighi del Responsabile
Il Responsabile:
1. tratta i dati solo su istruzione documentata del Titolare (il Contratto, questo accordo e le impostazioni della piattaforma configurate dal Titolare);
2. garantisce che chi tratta i dati per suo conto sia vincolato alla riservatezza;
3. adotta le misure di sicurezza dell'allegato A (art. 32 GDPR);
4. non ricorre a un altro responsabile senza autorizzazione scritta del Titolare; sono autorizzati fin d'ora i sub-responsabili dell'allegato B. Comunica in anticipo eventuali modifiche, dando al Titolare la possibilità di opporsi;
5. assiste il Titolare nel rispondere alle richieste degli interessati (artt. 15-22 GDPR), ad esempio estraendo, correggendo o cancellando i dati di uno studente;
6. assiste il Titolare negli obblighi degli artt. 32-36 (sicurezza, violazioni, valutazione d'impatto);
7. comunica al Titolare **senza ingiustificato ritardo e comunque entro 48 ore** qualsiasi violazione dei dati personali di cui venga a conoscenza, con le informazioni disponibili;
8. al termine del Contratto, a scelta del Titolare, restituisce i dati in formato leggibile (CSV/JSON) e li cancella entro [30] giorni, salvo obblighi di legge;
9. mette a disposizione le informazioni necessarie a dimostrare il rispetto di questo articolo e consente verifiche ragionevoli, con preavviso di almeno [15] giorni.

## 4. Obblighi del Titolare
Il Titolare:
1. fornisce l'informativa agli interessati (la piattaforma include un modello alla pagina /privacy.html da completare);
2. decide quali dati rendere pubblici sul sito (nomi completi, abbreviati o nascosti) e chi può accedere all'area organizzatori;
3. crea gli account solo per personale autorizzato e li disattiva quando non servono più;
4. stabilisce i tempi di conservazione (es. firme dei capitani, archivio storico).

## 5. Trasferimenti fuori dall'UE
I dati del database restano in UE. Alcuni sub-responsabili hanno sede negli Stati Uniti; i trasferimenti
avvengono sulla base dell'EU-US Data Privacy Framework o di clausole contrattuali standard.

## 6. Responsabilità
Ciascuna parte risponde secondo l'art. 82 GDPR. [Eventuali limiti di responsabilità da concordare nel Contratto.]

---

### Allegato A – Misure di sicurezza
- Connessioni cifrate (HTTPS) e dati cifrati a riposo presso il fornitore del database.
- Accesso all'area organizzatori solo con account personale; ruoli separati (Super Admin, gestione partite, sola lettura).
- Regole di accesso nel database (Row Level Security): il pubblico non legge i nomi completi degli studenti, ma solo la forma scelta dal Titolare.
- Funzioni amministrative eseguibili solo da utenti autenticati con il ruolo adatto.
- Registro delle modifiche con utente, data, valori precedenti e motivazione; registro degli accessi ai dati sensibili.
- Registrazione libera di nuovi account disattivata; account creati solo dal Super Admin.
- Backup del database [indicare frequenza e piano Supabase] e procedura di ripristino.
- Chiave di servizio del database conservata solo nelle funzioni server, mai nel sito.

### Allegato B – Sub-responsabili autorizzati
| Fornitore | Servizio | Sede / dati |
|---|---|---|
| Supabase Inc. | Database, autenticazione, funzioni server | Regione UE [indicare] |
| GitHub Inc. (GitHub Pages) | Pubblicazione delle pagine del sito | USA (DPF); non conserva dati degli studenti |
| Telegram | Canale avvisi pubblico (facoltativo) | Solo avvisi pubblici, nessun dato degli studenti oltre a quelli già pubblici |
| Servizi push dei browser | Consegna notifiche (facoltative) | Nessun dato personale degli studenti |
| Jotform | Assistente per coordinatori (facoltativo) | Non vanno inseriti dati degli studenti |

Luogo e data ____________________

Il Titolare ____________________     Il Responsabile ____________________
