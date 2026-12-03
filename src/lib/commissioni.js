// Come si divide una commissione.
//
// Sta in un file suo, senza una sola importazione, per due motivi. Il primo e'
// che queste regole si possono provare: `commissioni.test.js` le esegue senza
// dover far finta di avere un database. Il secondo e' che vivevano in quattro
// copie a mano sparse fra App.js, ControlloAccessi e la notifica di pagamento,
// e stavano divergendo: un agente poteva ricevere una notifica con una cifra
// diversa da quella scritta sulla sua dashboard. Chi aggiunge una regola la
// aggiunge qui, non dove gli capita.
//
// L'ordine conta, e non e' negoziabile:
//
//   1. il segnalatore prende il 30% del TOTALE, prima di tutti;
//   2. quello che resta e' la base su cui si calcola la quota dell'agente;
//   3. cio' che avanza e' di KeyPrime, e solo allora si guarda il referente.
//
// Conseguenza: il costo del segnalatore lo sopportano in proporzione l'agente
// e l'agenzia. Prima il 30% veniva tolto solo a KeyPrime, e con un agente al
// 70% l'agenzia restava a zero.

// --- Segnalatore ------------------------------------------------------------

export const QUOTA_SEGNALATORE = 30;

// Quanto resta da dividere dopo aver pagato il segnalatore, in centesimi di
// unita' (1 = tutto, 0.7 = il 70%).
export function restoDopoSegnalatore(lead) {
  return lead?.segnalatore ? 1 - QUOTA_SEGNALATORE / 100 : 1;
}

// --- Lead comprati dall'agenzia ---------------------------------------------

// Si marca sul referente, perche' la domanda e' sempre la stessa: chi ha
// portato questo lead. Qui la risposta e' "la pubblicita', pagata da
// KeyPrime", e non uno dei due soci.
export const REFERENTE_LEAD_ADS = 'Lead Ads';
export const QUOTA_AGENTE_LEAD_ADS = 60;

export function eLeadAds(lead) {
  return (lead?.referente || '').trim().toLowerCase() === REFERENTE_LEAD_ADS.toLowerCase();
}

// --- La quota dell'agente ---------------------------------------------------

// Percentuale del totale che spetta a chi ha chiuso la vendita.
//
// Il valore torna gia' al netto della trattenuta del segnalatore, cosi' chi
// chiama non deve ricordarsi di toglierla: e' esattamente la dimenticanza che
// aveva fatto sparire i soldi di Edoardo su Portside.
export function percentualeAgente(lead, utenteAgente) {
  // Sulla pubblicita' il lead l'ha pagato l'agenzia: l'agente scende al 60% e
  // il 40% resta netto KeyPrime. Vale per chiunque chiuda, socio compreso —
  // per questo il controllo viene prima di quello sul ruolo.
  if (eLeadAds(lead)) {
    return QUOTA_AGENTE_LEAD_ADS * restoDopoSegnalatore(lead);
  }

  // Il socio che vende non prende una commissione da agente: prende la sua
  // quota societaria, che dipende da chi ha portato il lead.
  if (utenteAgente?.ruolo === 'agente_admin') {
    const quota = lead?.referente === 'Giovanni' ? 70 : 30;
    return quota * restoDopoSegnalatore(lead);
  }

  const pct = utenteAgente?.commission_pct;
  const base = pct === null || pct === undefined ? 70 : Number(pct);
  return base * restoDopoSegnalatore(lead);
}

// --- Il conto intero --------------------------------------------------------

// Tutte e tre le voci insieme, che e' il modo giusto di guardarle: devono
// sempre sommare al totale, e KeyPrime non deve mai finire sotto zero.
export function ripartizione(lead, utenteAgente) {
  const totale = Number(lead?.valore || 0) * (lead?.commission_pct || 5) / 100;
  const segnalatore = lead?.segnalatore ? totale * (QUOTA_SEGNALATORE / 100) : 0;
  const agente = lead?.agente ? totale * (percentualeAgente(lead, utenteAgente) / 100) : 0;
  return { totale, segnalatore, agente, keyprime: totale - segnalatore - agente };
}
