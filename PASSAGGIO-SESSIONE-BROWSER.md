# Prompt per la nuova sessione (da lanciare sul computer di Pellegrino)

Lanciare `claude` dentro la cartella del progetto `keyprime-sales`, poi incollare
tutto quello che sta sotto la riga.

---

Sei su KeyPrime (agenzia immobiliare Dubai, titolare Pellegrino Bozzella).
Leggi `CLAUDE.md`: e' la memoria di lavoro e vale piu' di questo prompt.
Tutto il lavoro del 27-28 dicembre e' gia' su `main`, quindi non serve
cambiare ramo: basta `git pull`. Questo stesso file sta nel repository, come
`PASSAGGIO-SESSIONE-BROWSER.md`.
Rami: sviluppa su `claude/<argomento>`, la produzione e' `main`.
**Le campagne partono fra pochi giorni**: la priorita' e' che un lead entri,
venga assegnato in rotazione e riceva la conferma senza interventi manuali.

Questa sessione gira sul computer, quindi **hai il browser con le sessioni gia'
aperte**. E' l'unica ragione per cui esisti: tutto il resto e' gia' stato fatto
da una sessione in cloud, che il browser non ce l'aveva.

## Fatto e verificato il 28/12 (non rifarlo)

La causa per cui dal 3 al 26 dicembre non e' entrato un lead era la
**Vercel Authentication**: i cron di Vercel chiamano l'URL `.vercel.app` del
deployment, che la "Standard Protection" copriva, quindi prendevano 401 dal
bordo **prima che la funzione girasse**. Nessuna traccia da nessuna parte,
perche' non c'era niente da tracciare.

Interventi gia' fatti, tutti verificati con prove:
- `ssoProtection` portato da `all_except_custom_domains` a `preview`.
- `CRON_SECRET` generata e scritta nelle env di produzione (valore mai mostrato).
- Produzione ridistribuita a parita' di codice per far entrare la variabile.
  Dopo: l'intestazione falsificata `x-vercel-cron` prende 401, quindi la falla
  del relay aperto e' chiusa. (Non cercare un id di deployment preciso: ogni
  push su `main` ne crea uno nuovo e ri-registra i cron da solo.)
- Prima: commit `d8895928` (il giro dei lead non muore piu' in un 401 muto),
  `c5aa70d6`, `69c346fd` (un indirizzo `@keyprimere.com` non e' mai un lead),
  `b44aabf2` (due workflow GitHub come rete di sicurezza, fermi al 401 finche'
  manca `KP_JOB_SECRET`).

**L'unica cosa non verificata**: spento il ripiego, il cron funziona solo se
Vercel firma davvero con `Authorization: Bearer <CRON_SECRET>`. Doveva
verificarsi alle 06:37 UTC del 29/12. **Controllalo per primo**:
`app_settings` key `ghl_pull` -> `value->>'ultimo_giro_iso'` deve stare fra le
06:37 e le 07:37 UTC. Se e' a un altro orario, era un browser col portale
aperto (guarda `app_sessions.last_seen_at`), non il cron. Se non si e' mosso,
Vercel non firma: cancella `CRON_SECRET` dalle env e ridistribuisci, che
riattiva il ripiego.

## Quello che serve il browser (il tuo compito)

1. **Riagganciare il connettore GHL.** Oggi `list_locations` vede solo
   `KzCZHYcMDxOZMD7KBuZV` (fiscalistadubai.com), e `get-location` su
   `Yjm3Uvb0rc8mRuraj7ad` da' `LOCATION_NOT_AUTHORIZED`. Riautorizzare
   selezionando **tutte** le sotto-location, oppure creare un Private
   Integration token dentro il sotto-account KeyPrime.
2. **Fuso della location**: e' `Europe/Amsterdam` su un'agenzia di Dubai, e
   l'API non ha operazioni per le impostazioni della location. Va messo a
   `Asia/Dubai` a mano, altrimenti le 9:00-18:00 dei calendari sono le
   12:00-21:00 di Dubai.
3. **Landing di campagna**: `uae.keyprimere.com/imtiaz-raw-district` e'
   un **funnel GHL** (confermato da `x-ghl-serve-region`), non il Next.js di
   `keyprime-lead`. Pellegrino la vuole rigenerata. L'API GHL non scrive le
   pagine dei funnel, quindi si fa nell'interfaccia. Contenuto attuale: RAW
   District by Imtiaz su Sheikh Zayed Road, 7 sezioni, piani 50/50 e 60/40,
   consegna Q1 2029, CTA finale "Vuoi sapere di piu' su RAW District?".
   Non e' morta: il 403 con `curl` e' solo lo User-Agent, con uno da browser
   risponde 200.
4. **Knowledge base** `nPT7tjulrU7cftXU41p0`: da riempire con fonti ufficiali
   soltanto (Dubai Land Department, RERA).

## Una correzione da dire a Pellegrino

Chiede "un modulo per ogni singolo agente in rotazione". **Non va fatto**: la
rotazione avviene gia' a valle, nel portale. Il modulo crea il contatto in GHL,
`pull-lead.mjs` lo prende, `webhook.mjs` lo assegna, e la mail di conferma
pesca il link del calendario dell'agente da `user_credentials.ghl_calendario_url`.
Un modulo per agente **romperebbe** la rotazione. Ne serve uno solo, ed e'
gia' quello incorporato in entrambe le pagine: `AiobyCSmW3Wb3FNWQIQ2`.

Inoltre il "60-40" che il passaggio di consegne di dicembre chiamava "split dei
lead" e' quasi certamente il **piano di pagamento** dell'immobile, che sta
scritto proprio su quella landing accanto al 50/50. Da confermare con lui.

E i campi nascosti utm non servono: l'attribuzione non passa dal modulo.
`referente = 'Lead Ads'` viene da `lead.canale`, che `webhook.mjs` ricava da
`utm_source`, che `aPayload()` prende da `attributionSource` /
`lastAttributionSource` **della scheda contatto**, che GHL compila da solo alla
visita del funnel.

## Il lavoro di codice che resta, e che NON serve il browser

Le risposte di qualificazione arrivano all'agente come **nota in testo libero
senza etichette**. In `aPayload()` dentro `api/ghl/pull-lead.mjs`:

```js
const testoLibero = (c.customFields || [])
  .map((f) => (typeof f?.value === 'string' ? f.value.trim() : ''))
  .filter((v) => v && v.length > 2)
  .join(' · ') || null;
```

Incolla i valori con ` · ` senza dire quale risposta e' quale, e scarta i
valori di 2 caratteri o meno, quindi un "Si" sparisce. L'agente legge
"Acquisto · Villa · Oltre 5M AED · Subito 1-3 mesi" e non sa cosa sia cosa.

**Gli id dei campi sono stati ricavati il 28/12 leggendo il widget pubblico del
modulo** (`https://api.leadconnectorhq.com/widget/form/AiobyCSmW3Wb3FNWQIQ2`),
che si scarica con uno User-Agent da browser **anche col connettore ripuntato
altrove**. Non serve l'API per riaverli:

| Chiave | Id del campo | Etichetta | Opzioni |
|---|---|---|---|
| `scopo` | `1SPVXxnUSNftnPIw569e` | Scopo | Acquisto, Affitto |
| `tipologia_immobile` | `5uLV03j5oeargH64XdEz` | Tipologia immobile | Appartamento, Commerciale, Terra edificabile, Villa |
| `budget` | `Twur6mJcJhCDdEz5AQSB` | Budget | Fino a 500K AED, 500K - 1M AED, 1M - 2M AED, 2M - 5M AED, Oltre 5M AED |
| `tempistica` | `HtC3w50cGMIlb4p9i98W` | Tempistica | Subito 1-3 mesi, 3-6 mesi, 6-12 mesi, Oltre 1 anno |
| `hai_gi_investito_negli_uae` | `mYKJ5NqenpSmemIs91sn` | Hai gia' investito negli UAE? | Si, No, Vorrei farlo |

Mappa id -> etichetta e scrivi la nota in forma leggibile
("Budget: Oltre 5M AED").

**Il budget NON va su `sales.valore`.** `CLAUDE.md` diceva di portarlo li':
e' sbagliato, verificato il 28/12. Quella colonna alimenta il calcolo delle
commissioni (`src/lib/commissioni.js:75` e `src/lib/leads.js:268`:
`Number(lead.valore || 0) * (lead.commission_pct || 5) / 100`), quindi una
fascia di budget dichiarata diventerebbe una **commissione inventata** su un
lead che non ha venduto niente: soldi non guadagnati mostrati all'agente e
conti dell'agenzia falsati. E' la regola "niente numeri finti" presa nel punto
peggiore. Serve una colonna dedicata (es. `budget_dichiarato`), che oggi non
c'e' e va creata con una migrazione.

`aPayload` e' esportata apposta per essere provata senza chiamare GHL.
Prova: `CI=true npx react-scripts test --watchAll=false` (erano 23/23).

## Variabili d'ambiente ancora mancanti su Vercel

- **`PF_API_KEY`**: `/api/sync-projects` risponde 500 e muore prima di
  scrivere. `pf_projects` ha 3170 righe tutte ferme al 20 ottobre.
- **`KP_JOB_SECRET`**: serve solo se si vogliono i workflow GitHub come rete di
  sicurezza. Va messa **sia** su Vercel **sia** nei secret del repository, con
  lo stesso valore.

## Regole che non si negoziano

- Si scrive **in italiano**: funzioni, variabili, commenti, messaggi, commit.
- **Non dichiarare fatto quello che non hai visto.** Build: `CI=true npx
  react-scripts build`.
- `build/` e `node_modules/` sono **tracciati**: prima di committare
  `git checkout -- build node_modules`.
- Utente di collaudo `__anteprima_tema__`: si riaccende, si prova, **si
  rispegne subito** con `attivo = false` e password casuale.
- Oro pieno `#c9a84c` sta a 2,29:1 col bianco: non porta testo bianco. Per
  scrivere in oro serve `#836a27`.
- Niente segreti nel codice e nessun dato personale nei log.
- Token GHL, OneSignal e Resend passati in chat vanno considerati esposti.
