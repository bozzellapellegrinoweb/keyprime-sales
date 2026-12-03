// Chiamate agli endpoint serverless del portale.
// Ogni richiesta porta il token di sessione: /api/send-email, /api/send-push e
// gli endpoint GHL rifiutano chi non ha una sessione valida.

import { getToken } from './auth';

async function chiama(percorso, corpo) {
  const token = getToken();
  let risposta;
  try {
    risposta = await fetch(percorso, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { 'x-kp-token': token } : {})
      },
      body: JSON.stringify(corpo || {})
    });
  } catch {
    return { ok: false, error: 'Connessione non disponibile' };
  }

  let dati = null;
  try { dati = await risposta.json(); } catch {}

  if (!risposta.ok) {
    return {
      ok: false,
      error: estraiErrore(dati) || `Errore ${risposta.status}`,
      stato: risposta.status
    };
  }
  return { ok: true, ...dati };
}

function estraiErrore(dati) {
  if (!dati) return null;
  if (typeof dati.error === 'string') return dati.error;
  if (dati.error?.message) return dati.error.message;
  if (dati.dettaglio?.message) return dati.dettaglio.message;
  return null;
}

// --- Notifiche --------------------------------------------------------------

export function inviaEmail(to, subject, html) {
  return chiama('/api/send-email', { to, subject, html });
}

// Come `inviaEmail`, ma si dice CHI avvisare invece di a quale indirizzo:
// `{ username }`, `{ nome }` oppure `{ ruolo: 'admin' }`. L'indirizzo lo
// risolve il server, che ha sessione e `service_role`. Da preferire sempre
// quando il destinatario e' una persona del team: cosi' il browser non ha
// mai bisogno di conoscere i recapiti dei colleghi.
export function inviaEmailA(destinatario, subject, html) {
  return chiama('/api/send-email', { destinatario, subject, html });
}

export function inviaPush(title, message, url = null, target = { type: 'admin' }) {
  return chiama('/api/send-push', { title, message, url, target });
}

// --- GoHighLevel ------------------------------------------------------------

// Allinea contatto e opportunita' su GHL. Si chiama senza bloccare la UI:
// se GHL e' giu' o non configurato, il lavoro nel portale non si ferma.
export function sincronizzaGhl({ saleId, clienteId }) {
  return chiama('/api/ghl/sync-contact', { sale_id: saleId, cliente_id: clienteId });
}

export function inviaMessaggioGhl({ saleId, clienteId, canale, testo, oggetto }) {
  return chiama('/api/ghl/send-message', {
    sale_id: saleId, cliente_id: clienteId, canale, testo, oggetto
  });
}

export function avviaSequenzaGhl({ saleId, clienteId, workflow, workflowId }) {
  return chiama('/api/ghl/trigger-workflow', {
    sale_id: saleId, cliente_id: clienteId, workflow, workflow_id: workflowId
  });
}

// Sincronizzazione "a perdere": utile quando l'esito non deve bloccare
// l'operazione dell'agente (es. cambio stato pipeline).
export function sincronizzaGhlInSilenzio(args) {
  sincronizzaGhl(args).catch(() => {});
}

// Legge pipeline e workflow dalla location GHL: serve al pannello
// Impostazioni per far scegliere da un elenco invece di incollare id.
export async function leggiConfigGhl() {
  const token = getToken();
  try {
    const risposta = await fetch('/api/ghl/config', {
      headers: token ? { 'x-kp-token': token } : {}
    });
    const dati = await risposta.json().catch(() => null);
    if (!risposta.ok) return { ok: false, error: estraiErrore(dati) || `Errore ${risposta.status}` };
    return { ok: true, ...dati };
  } catch {
    return { ok: false, error: 'Connessione non disponibile' };
  }
}

/* Va a prendere in GHL i lead arrivati dall'ultimo giro.
 *
 * Serve perche' GHL non ce li spinge: l'azione "Webhook" vive dentro un
 * workflow, e l'API dei workflow e' chiusa su questo sotto-account. Invece di
 * dipendere da un pezzo costruito a mano, il portale se li va a prendere.
 *
 * Il giro e' idempotente: una sentinella in app_settings tiene il punto, e
 * chiamarlo due volte di fila non crea niente la seconda. Per questo lo puo'
 * far scattare chiunque sia dentro, senza chiedere permessi particolari.
 */
export function tiraLeadGhl() {
  return chiama('/api/ghl/pull-lead');
}
