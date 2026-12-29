# KeyPrime — memoria di lavoro

Appunti per chi riprende in mano questo codice. Non e' il manuale operativo
(quello e' `SETUP.md`, scritto per Pellegrino): qui ci sono le decisioni gia'
prese, le trappole che hanno gia' fatto perdere tempo, e cosa resta aperto.

## Com'e' fatto l'insieme

Due applicazioni, **un solo database Supabase** (`wqtylxrrerhbxagdzftn`):

| | Dove | Cos'e' |
|---|---|---|
| `keyprime-sales` | `portal.keyprimere.com` | Il gestionale interno. React 18 + CRA, un `src/App.js` monolitico in via di smontaggio |
| `keyprime-lead` | `www.keyprimere.com` | Il sito pubblico. Next.js 16 App Router |

Le funzioni serverless del portale stanno in `api/` (Vercel). `api/_lib/`
contiene gli aiutanti: `auth.mjs` (sessioni), `supabase.mjs`, `ghl.mjs`.

## Autenticazione: non e' Supabase Auth

Il portale ha il **suo** login: `app_login` emette un token UUID che vive in
`localStorage` e in `app_sessions`. Non esiste `auth.uid()`, quindi le policy
RLS non possono appoggiarsi a Supabase Auth.

Conseguenza pratica: tutto cio' che deve rispettare un permesso passa da
funzioni `SECURITY DEFINER` che prendono `p_token` come primo argomento e
chiamano `app_session_user(p_token)`. Lo schema e' quello di `app_settings_set`
— copiarlo, non inventarne un altro.

Lato serverless l'equivalente e' `requireSession(req, res, supabase, { ruoli })`
in `api/_lib/auth.mjs`, col token nell'intestazione `x-kp-token`.

## Sicurezza: due mondi

**Fatto bene** (tabelle nuove): `immobili` e `richieste` hanno RLS attivo, non
concedono niente ad `anon` tranne — per `immobili` — le righe con
`pubblicato = true`, perche' quella tabella la legge il sito pubblico con la
chiave anonima. Letture delle bozze e scritture passano dalle funzioni.

**Chiuso il 23/11** (era il debito piu' grosso): `sales` e `clienti` avevano
RLS disattivato e con la chiave `anon` — che sta nel bundle pubblico, la
scarica chiunque — si leggevano e si scrivevano. Ora hanno RLS con policy per
ruolo. `users`, `cliente_interazioni` ed `email_log` sono chiuse e basta:
nessuno le legge.

Come fa il database a sapere chi sta chiedendo, visto che non c'e'
`auth.uid()`: **PostgREST passa le intestazioni della richiesta a SQL**. Il
client mette il token di sessione in `x-kp-token` (vedi
`src/lib/supabaseClient.js`, che per questo passa da un `fetch` proprio: le
`global.headers` si fissano alla creazione, il token no), e
`kp_sessione()` / `kp_nome()` / `kp_ruolo()` lo leggono da
`current_setting('request.headers', true)::json`. Le policy si appoggiano a
quelle tre. Provato: senza token `sales` e `clienti` rispondono 0 righe (erano
33 e 38), con token admin 33 e 38, con token agente solo i propri.

**Le viste scavalcano RLS.** Una vista gira coi permessi di chi la possiede, non
di chi la interroga, a meno di `security_invoker`. Per questo
`sales_with_commissions` e `team_members` erano leggibili da chiunque anche con
RLS accesa sotto: `team_members` dava nome, email, username, telefono,
commissioni e ultimo accesso di tutti e dodici. Rimedio per entrambe: `revoke`
sulla vista e lettura da una funzione — `sales_visibili()` e `team_visibile()`.
Se nasce un'altra vista su dati del team, vale lo stesso.

Il taglio di `team_visibile()` e' voluto cosi': fra colleghi restano visibili
nome, ruolo, email, username, telefono (sono dodici persone che lavorano
insieme, e gli username sono `nome.cognome`); sono riservate ad admin, o alla
propria riga, le cose che un agente non deve sapere dei colleghi —
`commission_pct`, `last_login_at`, `must_change_password`, `ghl_user_id`.
Resta aperto che un membro loggato veda i recapiti dei colleghi: per toglierlo
bisogna spostare lato server le notifiche che oggi leggono l'email del
destinatario dal browser (`convertLeadToSale`, `updateSale`, `createTask`).

Le funzioni serverless non passano da qui: usano la `service_role`, che
scavalca RLS. Verificato il 23/11 che sia configurata su Vercel
(`/api/ghl/config` risponde `service_role_configurata: true`) — senza, si
fermerebbero tutte.

`api/proxy-image.js` era un proxy aperto (SSRF). Ora: solo https, niente
redirect, solo risposte immagine, e il nome si risolve per rifiutare gli
indirizzi privati. Non riaprirlo "per comodita'".

## Convenzioni

**Si scrive in italiano**: nomi di funzioni, variabili, commenti, messaggi.
Le eccezioni sono i nomi imposti da librerie (`useState`) e le colonne gia'
esistenti.

**Il prefisso `use`** lo pretende la regola dei hook di React. E' gia' costato
due build: `usaMovimento` e `usaPaginazione` non compilano.

**Colori**: solo da `src/lib/theme.js` e dalle classi rimappate in
`tailwind.config.js`. Le scale neutre sono **rovesciate di proposito**
(`zinc-800` e' chiaro). Regola che non si negozia: **l'oro pieno `#c9a84c` sta
a 2,29:1 col bianco** — non puo' portare testo bianco, ci va l'inchiostro
navy. Per scrivere in oro serve `#836a27`.

**Tailwind si compila al build.** Il CDN caricava il compilatore nel browser e
ricompilava a ogni cambio di classe: era meta' del costo di ogni interazione
(misurato). Non reintrodurlo.

## Verificato nel browser il 29/12 (ora di Dubai)

Visto, non dedotto. Dove contraddice quanto scritto sotto, vale questo.

- Fuso della location: e' gia' `Asia/Dubai`. Sui due widget di prenotazione il
  primo slot e' alle 9:00 di Dubai. I link in uso finiscono in `-dubai`
  (`giovanni-aguit-dubai`, `alessandro-banfi-dubai`).
- `mail.keyprimere.com`: dominio "verificato e pronto per l'invio".
- "Pipeline Lead KeyPrime": i sei stadi ci sono. Esiste anche una seconda
  pipeline, "Marketing Pipeline".
- Giovanni e Alessandro: ruolo Utente con visibilita' limitata ai dati assegnati.
- Landing: incorpora il modulo `AiobyCSmW3Wb3FNWQIQ2`. Il pie' di pagina porta
  ancora la vecchia ragione sociale ("KeyPrime For Real Estate").
- Knowledge base `nPT7tjulrU7cftXU41p0`: gia' piena, 24 pagine, tutte di
  dubailand.gov.ae (ultimo controllo mostrato 24/11). Il dettaglio degli URL e'
  nella scheda Web crawler.
- Email di Alessandro: aggiornata in `user_credentials`. In GHL NO: il
  salvataggio chiede una verifica via email al titolare.
- Connettore GHL: vede ancora solo l'altro sotto-account, va ricollegato.
- Cron: NON ancora verificato. Alle 22:50 UTC del 28/12 `ultimo_giro_iso`
  segnava 13:28 UTC del 28 (chiamata a mano). `CRON_SECRET` non e' stata toccata.
- Ramo `claude/charming-galileo-42lprg`: le 10 prove di qualifica passano. Non
  e' unito a `main`.
- Sul Mac di Pellegrino `main` ha 4 commit del 04/12 (obiettivo d'investimento,
  riquadri home) che non stanno su nessun ramo di GitHub.

Aggiornamento serale del 29/12:

- Il ramo del budget e' unito a `main` e in produzione (commit 9ef44375).
- "60-40" e' il piano di pagamento di Raw District. Sulle landing i piani di
  pagamento NON si nominano. La pagina di Raw District non e' stata toccata.
- Nuova landing generica in `keyprime-lead`, ramo `claude/landing-dubai`,
  rotta `/dubai`: in anteprima, non ancora online, in attesa del si' di
  Pellegrino. Invio del modulo da quella pagina ancora da provare.

## Come si verifica il lavoro

Non si dichiara fatto quello che non si e' visto. Il giro e':

```
CI=true npx react-scripts build      # CI=true tratta i warning come errori
# servire build/ su una porta, guidare con Playwright
# /opt/pw-browsers/chromium, playwright-core in /opt/node-tools/node_modules
```

Per entrare serve un utente: `__anteprima_tema__`. **Rito obbligatorio** —
si riaccende con una password nota, si fa la prova, e si rispegne subito con
`attivo = false` e una password casuale. Lasciarlo acceso e' un account agente
aperto su un indirizzo pubblico.

## Trappole che hanno gia' fatto perdere tempo

- **`Map` in `App.js` e' un'icona di lucide-react**, non la struttura dati.
  `new Map()` da' "Pr is not a constructor" e pagina bianca.
- **`innerText` restituisce il testo trasformato dal CSS**: cercare
  "Commissioni maturate" dove la pagina ha `text-transform: uppercase` non
  trova niente. Ha gia' prodotto un falso "manca meta' della dashboard".
- **In plpgsql `text[] || 'stringa'` non concatena**: tenta un cast e fallisce.
  Si usa `array_append`.
- **I merge con `main` fanno sempre conflitto** perche' le PR si uniscono in
  squash: il ramo ha i commit singoli, `main` la versione schiacciata. Si
  risolve con `--ours`, ma solo **dopo** aver verificato cosa si perde
  (`git diff origin/main -- file | grep '^-'`).
- **`build/` e `node_modules/` sono tracciati** in git. Prima di committare:
  `git checkout -- build node_modules`.
- **La coda dell'agente filtra su `agente`, non su `assegnato_a`.**
  `mySales` in `App.js` e' `sales.filter(s => s.agente === user.nome)`, mentre
  RLS e `sales_visibili()` lasciano passare anche `assegnato_a`. Un lead con
  solo `assegnato_a` arriva al browser e **non compare** in elenco: sembra un
  problema di permessi e non lo e'. La catena vera regge perche'
  `app_assign_round_robin` scrive tutti e due (`agente = coalesce(nullif(agente,
  ''), v_scelto)`), ma chi inserisce un lead a mano in SQL deve ricordarsene.
- **L'API di Vercel sbatte fuori chi la chiama in raffica**: dopo una
  sequenza rapida risponde 403 con la pagina "Vercel Security Checkpoint" al
  posto del JSON. Non e' il token: passa da sola dopo un paio di minuti.
  Falsificare lo User-Agent non e' la risposta — basta rallentare.
- **Lo strumento `execute_sql` di Supabase va in timeout** sui blocchi lunghi
  (`do $$ ... $$`, tabelle temporanee). Le istruzioni brevi passano. Conviene
  spezzare.

## Scelte di prodotto gia' prese

- **Un accento solo** (l'oro del marchio). Prima la UI usava dieci famiglie di
  colore in quasi cinquecento punti.
- **Niente numeri finti.** I riquadri non ancora attivi sulla home sono
  tratteggiati, marcati "In arrivo", e mostrano `— esempio: 42`. In un
  gestionale dove si vende davvero, "Contratti in scadenza: 3" manda un agente
  a cercare tre contratti che non esistono.
- **L'agente entra dal Riepilogo**, non dalla coda: la coda vuota e' una
  pagina bianca, il riepilogo ha sempre qualcosa.
- **L'agente non vede i dati dell'agenzia**: quote soci, netto KeyPrime,
  classifica dei colleghi. La separazione e' `vista = 'admin' | 'agente'` in
  `DashboardAdmin.js`.
- **Il portafoglio immobili e' condiviso** in lettura (tutto il pubblicato +
  le proprie bozze), ma si modifica solo il proprio. Lo decide il database.
- **`immobili.prezzo`** vuol dire prezzo di vendita **oppure canone annuo**
  per l'affitto: a Dubai l'affitto si quota per anno.
- **Un segnalatore puo' inserire un immobile, non pubblicarlo.**

## GoHighLevel: cosa si puo' fare da qui e cosa no

Location unica: `Yjm3Uvb0rc8mRuraj7ad` (company `TKb1V76Yu1nychT1uppg`).
L'accesso e' via connettore MCP, non via browser.

**Il limite che decide l'architettura**: l'API dei workflow risponde
`WORKFLOW_API_NOT_ENABLED_FOR_LOCATION`. Non e' un problema di token o di
scope — la funzione e' riservata a certi sotto-account. Quindi **ogni
automazione dentro GHL va costruita a mano nell'interfaccia**, e la regola
pratica e': tutto cio' che si puo' fare nel portale si fa nel portale, cosi'
il lavoro manuale in GHL resta un passo solo (il webhook di ingresso).

Non esiste nemmeno un'operazione per modificare le impostazioni della
location: **il fuso e' `Europe/Amsterdam` su un'agenzia di Dubai** e si
corregge solo a mano. Finche' resta cosi', le 9:00–18:00 di disponibilita'
dei calendari sono le 12:00–21:00 di Dubai. Verificato aprendo il widget:
primo slot alle 08:00 UTC.

Si puo' fare via API: utenti, calendari, contatti, opportunita', campi
personalizzati, tag, pipeline.

Creati il 2026-11-23:

| | id utente | calendario | link |
|---|---|---|---|
| Giovanni Aguit | `pBNgGBRKnfoMNCIdVMSN` | `iIsN5XdyoXVIaRXYw4Oj` | `/widget/bookings/giovanni-aguit` |
| Alessandro Banfi | `T78lJ6xvDeJX0poCREKJ` | `mxq1GwJzJEorNbP2wMfo` | `/widget/bookings/alessandro-banfi` |

Base dei link: `https://api.leadconnectorhq.com`. Entrambi ruolo `user` con
`assignedDataOnly`, cioe' vedono solo i propri dati — la stessa separazione
che fa RLS nel portale. I due id e i due link stanno in `user_credentials`
(`ghl_user_id`, `ghl_calendario_url`): la mail di conferma al lead pesca il
link da li', quindi cambiare agente in rotazione non richiede toccare codice.

**La posta ai clienti esce da GHL, non da Resend.** `mail.keyprimere.com` e'
gia' un dominio verificato sulla location. Resend resta per il portale
(avvisi agli agenti, promemoria) e come ripiego se GHL fallisce — quando
scatta si vede in `ghl_sync_log` come `conferma_lead_ripiego_resend`. Il
motivo e' il volume: le mail ai lead crescono con le campagne, quelle interne
no. In piu' la mail spedita da GHL resta attaccata alla conversazione del
contatto, quindi una risposta non si perde.

**Una pipeline sola per tutti**: `OKvPvoWtJKRZQx5kM20n` — "Pipeline Lead
KeyPrime", stadio di ingresso "Da contattare"
`016c2631-fe68-42a3-9afd-73c64e9d06cb`. Gli id stanno sull'anagrafica
(`ghl_pipeline_id`, `ghl_stadio_iniziale_id`).

Stadi: Da contattare, Call fissata, Qualificato, Proposta inviata, Trattativa,
Chiuso. Quando la rotazione assegna un lead nasce l'opportunita' li' dentro, e
il contatto passa in carico all'agente anche in GHL — senza, lui apre GHL e
non vede niente, perche' gira con `assignedDataOnly`.

Erano nate due pipeline separate, una per agente, poi accorpate: con
`assignedDataOnly` ciascuno vede comunque solo i propri, quindi la
separazione c'e' lo stesso e in piu' resta una lavagna unica per chi
amministra. Due pipeline avrebbero voluto dire due board da guardare, e tre
al terzo agente.

**Quello che in questa location NON c'e'** (verificato il 23/11, non dedotto):

- **nessun numero di telefono**: `active-numbers` risponde `No Twilio account
  found for location`. Senza numero non partono SMS, e WhatsApp non ha canale.
- **nessun agente AI**: `list-managed-agents` risponde zero.
- **i moduli si leggono ma non si creano**: l'API offre `get-forms` e
  `get-forms-submissions`, nessuna scrittura. Ne esiste uno solo, "Form 1
  landing keyprime" (`AiobyCSmW3Wb3FNWQIQ2`) — nato per i lead Meta di giugno,
  ma **non e' piu' quello di giugno**: vedi sotto.
- le landing delle campagne (`uae.keyprimere.com`) sono **funnel GHL**, non il
  Next.js di `keyprime-lead`: confermato dagli header `x-ghl-serve-region`.

Quindi la catena "WhatsApp qualifica e prenota la call" oggi non ha dove
appoggiarsi, e i moduli nuovi vanno fatti nell'interfaccia.

**L'indice di ricerca di GHL e' in ritardo sulla scrittura.** Un contatto
appena creato non compare subito in `/contacts/search`: misurato, il primo
giro trovava zero e quello dopo lo trovava. Non e' un bug del nostro codice.
Il giro ogni due minuti lo copre da solo, ma non fidarsi di una singola
chiamata subito dopo una creazione.

Trappola gia' incontrata: `openHours` vuole **una voce per giorno**
(`daysOfTheWeek: [1]`, poi `[2]`...). Passare `[1,2,3,4,5]` in una sola voce
da' `must be a valid day of week`.

## Il modulo lead e' gia' fatto, e i campi utm non servono

Verificato il 26/12 leggendo il widget pubblico del modulo
(`https://api.leadconnectorhq.com/widget/form/AiobyCSmW3Wb3FNWQIQ2`), che si
scarica senza passare dall'API e quindi **anche con il connettore ripuntato
altrove**. Utile sapere che si puo' fare: e' l'unica finestra su GHL che resta
aperta quando il connettore non autorizza la location.

Il modulo non e' piu' quello di giugno. Nella notte fra il 3 e il 4 dicembre
(01:38 → 02:46 UTC) ci sono state aggiunte le domande di qualificazione, e
oggi raccoglie:

| Campo | Chiave GHL | Opzioni |
|---|---|---|
| `full_name`, `phone`, `email` | standard | obbligatori |
| Scopo | `contact.scopo` | Acquisto, Affitto |
| Tipologia immobile | `contact.tipologia_immobile` | Appartamento, Commerciale, Terra edificabile, Villa |
| Budget | `contact.budget` | Fino a 500K AED, 500K-1M, 1M-2M, 2M-5M, Oltre 5M AED |
| Tempistica | `contact.tempistica` | Subito 1-3 mesi, 3-6 mesi, 6-12 mesi, Oltre 1 anno |
| Hai gia' investito negli UAE? | `contact.hai_gi_investito_negli_uae` | Si, No, Vorrei farlo (**obbligatorio**) |
| `terms_and_conditions` | — | checkbox, non obbligatorio |

**I campi nascosti utm e id annuncio non servono, e aggiungerli sarebbe lavoro
sprecato.** Con questa architettura l'attribuzione non passa dal modulo: il
webhook decide `referente = 'Lead Ads'` da `lead.canale`, che `webhook.mjs`
ricava da `utm_source` del payload; e il payload lo costruisce `aPayload()` in
`pull-lead.mjs` da `attributionSource` / `lastAttributionSource` **della scheda
contatto**, che GHL compila da solo sulla visita al funnel. E' esattamente il
motivo per cui il giro preferisce andarseli a prendere invece di aspettare un
webhook. I campi nascosti servirebbero solo se un giorno i lead arrivassero da
un workflow GHL che mappa campo per campo — cioe' la strada che qui non si usa.

Le risposte di qualificazione **ora arrivano etichettate** (28/12). Prima
`aPayload()` incollava i `customFields` con ` · ` e basta, quindi l'agente
leggeva "Acquisto · Villa · Oltre 5M AED · Subito 1-3 mesi" senza sapere
quale risposta fosse quale, e un "Si" spariva perche' il filtro scartava i
valori di due caratteri o meno. Adesso `leggiQualifica()` in `pull-lead.mjs`
mappa i cinque id a etichette e la nota si legge
"Scopo: Acquisto · Tipologia: Villa · Budget: Oltre 5M AED · Tempistica:
Subito 1-3 mesi · Gia' investito negli UAE: Si". Un id non in tabella non si
perde: finisce in coda come testo libero, col filtro sui valori corti che li'
ha ancora senso.

Resta **una riga sola**, non a capo: la mail all'agente passa la nota a
`riga('Richiesta', ...)`, che non manda a capo. Etichettarla risolve il
problema vero (quale risposta e' quale) senza toccare come si impagina.

Gli id si ricavano dal widget pubblico del modulo senza l'API (verificato il
28/12, col connettore ripuntato altrove):

| Chiave | Id del campo |
|---|---|
| `scopo` | `1SPVXxnUSNftnPIw569e` |
| `tipologia_immobile` | `5uLV03j5oeargH64XdEz` |
| `budget` | `Twur6mJcJhCDdEz5AQSB` |
| `tempistica` | `HtC3w50cGMIlb4p9i98W` |
| `hai_gi_investito_negli_uae` | `mYKJ5NqenpSmemIs91sn` |

**Il budget non va su `sales.valore`**: qui c'era scritto il contrario, ed era
sbagliato. Quella colonna alimenta le commissioni (`src/lib/commissioni.js:75`
e `src/lib/leads.js:268`: `Number(lead.valore || 0) * (lead.commission_pct ||
5) / 100`), quindi una fascia dichiarata diventerebbe una commissione inventata
su un lead che non ha venduto niente -- "niente numeri finti" presa nel punto
peggiore.

La colonna dedicata ora c'e': **`sales.budget_dichiarato`**, di testo, scritta
dal webhook da `budget_fascia`. E' testo di proposito: "Oltre 5M AED" non ha un
limite superiore, e inventargliene uno sarebbe un numero finto in un campo che
sembra un dato. `clienti.budget_max`, che e' numerico, resta per gli importi
veri e la fascia non ci entra (il webhook accetta solo cifre, verificato).
Visibile nella scheda del lead, scheda "Dati", solo quando c'e'.

**Trappola gia' pagata: una colonna nuova su `sales` non arriva al portale.**
Il portale non legge la tabella, legge `sales_visibili()`, che restituisce la
vista `sales_with_commissions`, e quella vista ha l'elenco delle colonne
scritto per esteso (in Postgres un `select s.*` si espande alla creazione).
Finche' non si rifa' la vista, la colonna c'e' nel database e non esiste per
l'interfaccia. `create or replace view` che **aggiunge in coda** passa e
conserva i permessi -- verificato: dopo il rifacimento `anon` e
`authenticated` restano senza `select` sulla vista. E' anche il motivo per cui
`canale`, `campagna`, gli `utm_*` e `ad_id`, che stanno su `sales` dal giro dei
lead, nel portale non si vedono: non sono nella vista.

## La landing delle campagne e' viva: il 403 era lo User-Agent

Il 26/12 `uae.keyprimere.com/imtiaz-raw-district` risultava 403 e sembrava
caduta. Non lo era: Cloudflare blocca lo User-Agent di curl. Con uno User-Agent
da browser risponde **200**, e le intestazioni confermano il funnel GHL
(`x-ghl-serve-region: us`, `server: cloudflare`). Il modulo
`AiobyCSmW3Wb3FNWQIQ2` e' incorporato nella pagina. Non serve un browser vero
per controllarla: serve `curl -A "Mozilla/5.0 ..."`. Prima di dare per morta
una pagina dietro Cloudflare, riprovare con uno User-Agent.

## Il giro dei lead si chiama in processo, non via HTTP

Il cron notturno (`/api/followup-reminders`, `37 6 * * *`) fa partire il giro
verso GHL prima dei promemoria. Fino al 26/12 lo faceva con un `fetch` su
`/api/ghl/pull-lead`, e quel fetch doveva rimettere in piedi a mano
l'autenticazione del cron: inoltrava `authorization` e `x-kp-secret`, che pero'
esistono solo se e' configurata CRON_SECRET o KP_JOB_SECRET. Non essendolo
nessuna delle due, il cron si autenticava su `followup-reminders` con
`x-vercel-cron` — che non veniva inoltrata, e che inoltrata non varrebbe
comunque perche' `checkCron` la accetta solo in assenza di segreti.

Quindi ogni notte la chiamata interna rispondeva **401**, e nessuno lo sapeva:
un 401 con corpo JSON si legge senza sollevare eccezioni, il `catch` non
scattava, e il codice guardava solo `esito?.creati`, che restava `undefined`.
Dal 3 al 26 dicembre non e' entrato un lead, e il sintomo visibile era solo
`app_settings.ghl_pull.ultimo_giro_iso` fermo al 21/12 **alle 13:30 UTC** —
un orario da portale aperto, mai le 06:37 del cron.

Rimedio: `pull-lead.mjs` esporta `eseguiGiro(supabase)`, che ritorna
`{ stato, corpo }` e non tocca `req`/`res`; l'handler HTTP fa solo
autenticazione e `res.status(stato).json(corpo)`. Il cron importa e chiama
quella funzione. Non c'e' piu' nessuna autenticazione da rifare fra due
funzioni dello stesso progetto.

La lezione generale: **un hop HTTP fra due funzioni serverless dello stesso
progetto e' un punto di rottura silenzioso**, perche' l'autenticazione va
ricostruita a mano e il fallimento torna come corpo JSON invece che come
eccezione. Il salto verso `/api/ghl/webhook`, dentro `pull-lead`, resta via
HTTP ed e' giusto cosi': ha un segreto suo (`GHL_WEBHOOK_SECRET`, configurata
e funzionante), e il webhook deve restare l'unico posto dove un lead nasce.

Un giro fallito adesso lascia una riga in `ghl_sync_log` con evento
`pull_lead_cron` ed esito `errore`. Senza, "non ha trovato lead" e "non e'
partito" restano indistinguibili — l'equivoco che e' costato tre settimane.

### Dove sta la verifica del cron, al 28/12 sera

Chiuso: la **Vercel Authentication** era la causa vera delle tre settimane
senza lead (i cron chiamano l'URL `.vercel.app` del deployment, che la
"Standard Protection" copriva, quindi 401 dal bordo prima che la funzione
girasse). `ssoProtection` ora e' `{"deploymentType":"preview"}` e l'URL del
deployment di produzione risponde dalla funzione, non dal bordo: provato, da'
`{"error":"Sessione non valida o scaduta"}` con 401 della funzione, non la
pagina di Vercel.

Non ancora verificato: **che Vercel firmi davvero** con
`Authorization: Bearer <CRON_SECRET>`. Non si puo' provare a comando, si vede
solo a cron scattato. La prova e' `app_settings.ghl_pull.ultimo_giro_iso`
**fra le 06:37 e le 07:37 UTC** del giorno dopo. Attenzione a non leggerci
dentro quello che non c'e': il 28/12 il campo segnava **13:28 UTC**, che non e'
il cron ma la chiamata a mano della sessione precedente, sette minuti prima del
deploy delle 13:35. Un orario qualsiasi non e' una prova di vita; nemmeno un
browser col portale aperto lo e' (quel giorno l'ultima `app_sessions.last_seen_at`
era delle 07:13). Se all'ora giusta non si e' mosso, Vercel non firma: si
cancella `CRON_SECRET` e si ridistribuisce, che riaccende il ripiego.

## Cosa resta aperto

1. **Notifiche che leggono i recapiti dal browser** (sopra): finche' ci sono,
   un membro loggato vede le email dei colleghi. Si chiude spostando la
   risoluzione del destinatario dentro `/api/send-email` e `/api/send-push`,
   che hanno gia' sessione e `service_role`.
2. **`richieste`**: tabella creata, **funzioni di lettura/scrittura mancanti**
   (migrazione interrotta da un timeout). Senza quelle la tabella e' inerte.
3. **Catena pubblicazione → vetrina** mai provata da capo a fondo: serve un
   immobile vero, perche' uno finto finirebbe sul sito pubblico.
4. **Riquadri ancora segnaposto**: Posta, Contratti in scadenza, Nuovo
   appuntamento. Servono le entita' corrispondenti.
5. **`/api/request-info`** (sito pubblico) manda il lead solo a GHL, non a
   `lead_registrations`: se il rientro da GHL non e' attivo, nell'Inbox del
   portale non compare.
6. **Token GHL** passato in chat: da rigenerare.
6-bis. **Variabili d'ambiente su Vercel** (riletto il 28/12 dall'API del
   progetto, non dedotto: `GET /v10/projects/<id>/env`):
   - **`CRON_SECRET` c'e'**, sola produzione, scritta il 28/12. Da quel
     momento il ripiego su `x-vercel-cron` e' spento, e infatti quella
     intestazione falsificata prende 401 — provato sia sull'URL `.vercel.app`
     del deployment sia su `portal.keyprimere.com`.
   - **`KP_JOB_SECRET` non c'e'**, quindi i due workflow GitHub (rete di
     sicurezza, `.github/workflows/`) falliscono tutti: `gh api .../actions/runs`
     li da' `failure` uno dopo l'altro. Per accenderli va messa **con lo stesso
     valore** in due posti, nelle env di produzione su Vercel e nei secret del
     repository, e la produzione va ridistribuita (una variabile nuova entra
     solo nei deployment successivi). **Il secret del repository lo deve
     mettere una persona**: provato il 28/12, l'API dei secret di GitHub
     Actions e' chiusa a queste sessioni (`gh api
     repos/.../actions/secrets/public-key` -> 403 "Access to this GitHub
     Actions path is not permitted through this proxy"). Quindi non ha senso
     scrivere prima il valore su Vercel: senza il gemello su GitHub la
     variabile resta un segreto che non apre niente, e infatti quel giorno e'
     stata scritta e poi tolta. Si parte da GitHub, poi Vercel con lo stesso
     valore, poi redeploy. Ora e' **sicuro** aggiungerla: con
     CRON_SECRET presente, `checkCron` prova prima il bearer, quindi il cron
     di Vercel continua a passare. Era la trappola di prima, quando
     CRON_SECRET non c'era.
   - **Promemoria sul `*/10` di GitHub**: i workflow schedulati di un repo
     pubblico non partono ogni dieci minuti. Misurato il 28/12 sulle corse
     vere: 18:36, 22:39, 02:24, 10:10, 20:54 — ore di distanza, non minuti.
     Resta una rete di sicurezza, non un sostituto di un cron puntuale.
   - **`PF_API_KEY` non c'e'**: `/api/sync-projects` risponde 500
     `PF_API_KEY non configurata` e muore prima di scrivere qualsiasi cosa.
     `pf_projects` ha 3170 righe tutte ferme al **20 ottobre 03:00 UTC** —
     cioe' lo slot del cron `0 3 * * *`, l'ultima volta che il job ha
     funzionato. L'archivio PropertyFinder e' vecchio di due mesi.
   - **Quale variabile aggiungere: `CRON_SECRET`, non `KP_JOB_SECRET`.**
     Vercel firma la chiamata del cron con `Authorization: Bearer
     <CRON_SECRET>` solo se CRON_SECRET esiste; senza, manda la sola
     `x-vercel-cron`. E il ripiego su quell'intestazione in `checkCron` vale
     *solo quando non c'e' nessun segreto configurato*. Aggiungere
     KP_JOB_SECRET da sola (come suggerisce il commento in cima a
     `followup-reminders.mjs` per il lancio a mano) spegnerebbe il cron:
     Vercel non firma, il ripiego si disattiva, 401 e silenzio. `checkCron`
     ora scrive un `console.error` esplicito in quel caso preciso.
     Configurare **entrambe** va bene; KP_JOB_SECRET **da sola** no.
6-ter. **Fuso della location** da correggere a mano (sopra).
7. **Dati sporchi** segnalati e mai corretti: un lead a valore `-2`, una zona
   senza nome da 7M, nessun telefono in anagrafica Team (0 su 12), email solo
   per 5 su 12. E **Alessandro Banfi ha `commission_pct = 0`**: non e' un
   valore mancante, e' uno zero, quindi `percentualeAgente` non ripiega sul
   70% di default e gli calcola commissione nulla.
8. **Dati del Calcolatore ROI** fermi al 2024-2025, e le zone di Fujairah sono
   dichiarate stime.

## Sveglia da GHL e modulo breve (29/12)

- `/api/ghl/pull-lead` accetta anche `x-kp-secret` = `GHL_WEBHOOK_SECRET`: GHL
  puo' svegliare il giro appena arriva un modulo. In produzione; la chiamata
  col segreto non e' ancora provata.
- Flusso GHL "Avvisa il portale (nuovi lead)": modulo inviato, attesa 2 minuti,
  webhook. E' in BOZZA: va incollato il segreto nell'intestazione e poi
  pubblicato.
- Le email ai lead e di marketing restano in GHL (scelta del titolare). Il
  portale raccoglie i lead e calcola le vendite. Da chiarire: anche il portale
  manda una conferma al lead, quindi puo' arrivarne doppia.
- Modulo breve `Z47fyeWfpVjdIjEgoudg` (scopo, budget, contatti), aggiunto al
  trigger del primo flusso email di GHL. Il vecchio modulo resta attivo.
- La landing `/dubai` (ramo `claude/landing-dubai`, anteprima) usa il modulo
  breve e dice "pagamento dilazionato": supera la regola di non nominare i piani.

## Cron verificato (29/12)

Dai log di Vercel: `/api/followup-reminders` e' partito il 29/12 alle 06:37:07
UTC e ha scritto "pull-lead dal cron: 0 lead nuovi su 0 trovati". Vercel firma
con `CRON_SECRET`, che NON va cancellata. Supera quanto scritto sopra sul cron
"non verificato". `ultimo_giro_iso` non basta come prova, perche' il portale
aperto lo sovrascrive (quel giorno alle 07:32).

## GHL, stato letto nel browser il 29/12 (pomeriggio di Dubai)

Supera quanto scritto sopra su "nessun numero" e "nessun canale WhatsApp".

- WhatsApp e' collegato: un numero statunitense ("Sarah Keyprime"), account
  approvato, verifica Meta Business non fatta. Due modelli attivi:
  `keyprime_contatto_agente` e `keyprime_promemoria_call`. Nessun flusso li usa.
- Il pulsante WhatsApp della mail di conferma GHL punta a un numero che non
  risulta su WhatsApp. I numeri dei due agenti sono ora in `user_credentials`.
- La notifica interna del flusso va a un indirizzo fisso, non all'agente.
- Nessun funnel: c'e' un solo sito web in GHL, non ce ne sono per agente.
- Il giro dei lead salta i contatti col tag `kp-portale` (commit fb466c83, in
  produzione): prima una vendita rientrava come lead e partiva la conferma.

## WhatsApp all'agente assegnato e prove (29/12, pomeriggio italiano)

- Mail "Ti chiama" del portale: c'e' il pulsante WhatsApp dell'agente assegnato
  (numero da `user_credentials.telefono`), commit 6ff51070 su `main`. Visto in GHL.
- Nuovo workflow GHL "WhatsApp agente assegnato (nuovi lead)", pubblicato
  (848a1bfb-8f25-4241-ae84-ef503e8b92ed): due trigger "Contatto aggiornato"
  (utente assegnato diventa Giovanni o Alessandro), condizione tag non include
  `kp-portale`, template `keyprime_contatto_agente`. Uno solo per tutti e due,
  perche' il template usa `{{user.first_name}}` e `{{user.calendar_link}}`.
- Workflow principale: tolto il pulsante WhatsApp con il numero sbagliato dalla
  mail. Resta la riga "Numero diretto" con lo stesso numero, da decidere.
- Due prove dal ramo `/dubai`: una a Giovanni, una ad Alessandro, opportunita'
  create, WhatsApp consegnati. **Il link di prenotazione nel WhatsApp esce
  vuoto**: in Impostazioni > Utenti il campo "Calendario" dei due agenti non e'
  selezionato. In attesa del si' per impostarlo.
- L'importazione a portale aperto puo' fermarsi se la scheda resta in secondo
  piano: ricaricando il portale riparte.
