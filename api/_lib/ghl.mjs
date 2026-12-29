// Client minimale per le API GoHighLevel v2 (LeadConnector).
//
// Le versioni dell'header `Version` non sono uniformi tra gli endpoint:
// contatti, conversazioni e opportunita' usano "v3", l'iscrizione ai workflow
// usa ancora "2023-02-21". Per questo la versione viaggia per chiamata.

const BASE = process.env.GHL_API_BASE || 'https://services.leadconnectorhq.com';

export const GHL_LOCATION_ID = process.env.GHL_LOCATION_ID || null;

export function ghlConfigured() {
  return Boolean(process.env.GHL_API_KEY && GHL_LOCATION_ID);
}

async function ghlFetch(path, { method = 'POST', body, version = 'v3' } = {}) {
  const token = process.env.GHL_API_KEY;
  if (!token) throw new Error('GHL_API_KEY non configurata');

  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Version: version,
      Accept: 'application/json',
      'Content-Type': 'application/json'
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });

  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = { raw: text }; }

  if (!res.ok) {
    const err = new Error(`GHL ${method} ${path} -> ${res.status}: ${text.slice(0, 500)}`);
    err.status = res.status;
    err.body = parsed;
    throw err;
  }
  return parsed;
}

// --- Contatti ---------------------------------------------------------------

// Crea o aggiorna il contatto facendo match su email/telefono secondo le
// regole anti-duplicato della location.
export function upsertContact({ nome, cognome, email, telefono, tags, source, assignedTo, customFields }) {
  const body = {
    locationId: GHL_LOCATION_ID,
    firstName: nome || undefined,
    lastName: cognome || undefined,
    email: email || undefined,
    phone: telefono || undefined,
    source: source || 'KeyPrime Portal',
    tags: tags && tags.length ? tags : undefined,
    assignedTo: assignedTo || undefined,
    customFields: customFields && customFields.length ? customFields : undefined
  };
  return ghlFetch('/contacts/upsert', { body, version: 'v3' });
}

// Il contatto passa in carico all'agente anche dentro GHL, non solo nel
// portale: altrimenti l'agente apre GHL e non trova il proprio lead, perche'
// gira con assignedDataOnly.
export function assegnaContatto(contactId, ghlUserId) {
  return ghlFetch(`/contacts/${contactId}`, {
    method: 'PUT',
    body: { assignedTo: ghlUserId },
    version: 'v3'
  });
}

export function addContactTags(contactId, tags) {
  return ghlFetch(`/contacts/${contactId}/tags`, { body: { tags }, version: 'v3' });
}

// --- Opportunita' -----------------------------------------------------------

export function createOpportunity({ pipelineId, pipelineStageId, nome, contactId, valore, assignedTo, status = 'open' }) {
  const body = {
    pipelineId,
    locationId: GHL_LOCATION_ID,
    name: nome,
    status,
    contactId,
    assignedTo: assignedTo || undefined,
    pipelineStageId: pipelineStageId || undefined,
    monetaryValue: valore ? Number(valore) : undefined
  };
  return ghlFetch('/opportunities/', { body, version: 'v3' });
}

export function updateOpportunity(opportunityId, { pipelineStageId, nome, valore, status }) {
  const body = {
    pipelineStageId: pipelineStageId || undefined,
    name: nome || undefined,
    monetaryValue: valore === undefined || valore === null ? undefined : Number(valore),
    status: status || undefined
  };
  return ghlFetch(`/opportunities/${opportunityId}`, { method: 'PUT', body, version: 'v3' });
}

// --- Conversazioni ----------------------------------------------------------

// `type` ammette SMS | Email | WhatsApp | IG | FB | Custom | Live_Chat.
// Nota: la documentazione marca `status` come obbligatorio, ma descrive lo
// stato di consegna, che non spetta al mittente dichiarare. Se GHL rispondesse
// 422 lamentando `status`, basta passarlo dal chiamante.
export function sendMessage({ tipo, contactId, testo, oggetto, html, fromNumber, toNumber, status }) {
  const body = {
    type: tipo,
    contactId,
    message: testo || undefined,
    subject: oggetto || undefined,
    html: html || undefined,
    fromNumber: fromNumber || undefined,
    toNumber: toNumber || undefined,
    status: status || undefined
  };
  return ghlFetch('/conversations/messages', { body, version: 'v3' });
}

// --- Workflow ---------------------------------------------------------------

export function addContactToWorkflow(contactId, workflowId, eventStartTime) {
  return ghlFetch(`/contacts/${contactId}/workflow/${workflowId}`, {
    body: eventStartTime ? { eventStartTime } : {},
    version: '2023-02-21'
  });
}

// --- Lettura con ripiego sulla versione ------------------------------------

// Per contatti, conversazioni, opportunita' e workflow la documentazione GHL
// non usa lo stesso valore di `Version`: alcuni endpoint sono su "v3", altri
// ancora su versioni datate. Invece di indovinare, provo le varianti e
// riporto quale ha risposto, cosi' la configurazione si scopre da se'.
const VERSIONI_LETTURA = ['v3', '2021-07-28', '2023-02-21'];

export async function ghlGetConRipiego(path) {
  const tentativi = [];
  for (const version of VERSIONI_LETTURA) {
    try {
      const dati = await ghlFetch(path, { method: 'GET', version });
      return { ok: true, version, dati, tentativi };
    } catch (err) {
      tentativi.push({ version, stato: err.status || null, errore: err.message.slice(0, 200) });
      // 401/403 sono problemi di token o scope: insistere con altre versioni
      // non cambia nulla.
      if (err.status === 401 || err.status === 403) break;
    }
  }
  return { ok: false, tentativi };
}

// --- Contatti nuovi, da andare a prendere ----------------------------------

// GHL non ci spinge i lead: l'API dei workflow e' chiusa su questo
// sotto-account, quindi l'azione "Webhook" si puo' solo aggiungere a mano
// nell'interfaccia. Invece di dipendere da quel passo, li andiamo a prendere.
//
// Non e' un ripiego: la scheda del contatto porta attributionSource, che ha
// utm, campagna, annuncio, referrer e perfino la landing — piu' di quanto un
// webhook passerebbe senza mappare i campi a mano.
//
// Ordine crescente di proposito: si avanza una sentinella e si riprende da
// dove si era rimasti, quindi i piu' vecchi vanno elaborati per primi.
export async function contattiDopo(dopoIso, limite = 25) {
  const body = {
    locationId: GHL_LOCATION_ID,
    pageLimit: Math.min(limite, 100),
    filters: [{ field: 'dateAdded', operator: 'range', value: { gt: dopoIso } }],
    sort: [{ field: 'dateAdded', direction: 'asc' }]
  };
  // Stessa storia delle letture: la versione giusta per questo endpoint non
  // e' la stessa di contatti e opportunita'. Invece di indovinare, si prova.
  let ultimo = null;
  for (const version of ['2021-07-28', 'v3', '2023-02-21']) {
    try {
      const dati = await ghlFetch('/contacts/search', { body, version });
      return Array.isArray(dati?.contacts) ? dati.contacts : [];
    } catch (err) {
      ultimo = err;
      if (err.status === 401 || err.status === 403) break;
    }
  }
  throw ultimo || new Error('Ricerca contatti GHL fallita');
}

export function listaPipeline() {
  return ghlGetConRipiego(`/opportunities/pipelines?locationId=${encodeURIComponent(GHL_LOCATION_ID)}`);
}

export function listaWorkflow() {
  return ghlGetConRipiego(`/workflows/?locationId=${encodeURIComponent(GHL_LOCATION_ID)}`);
}

// --- Log --------------------------------------------------------------------

// Ogni scambio con GHL finisce in ghl_sync_log: quando qualcosa non torna,
// la risposta completa di GHL e' la' dentro invece che in un log di Vercel.
export async function logSync(supabase, row) {
  try {
    await supabase.from('ghl_sync_log').insert([row]);
  } catch (err) {
    console.error('ghl_sync_log insert fallito:', err.message);
  }
}
