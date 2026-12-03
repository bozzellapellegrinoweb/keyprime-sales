// Invio email dal client. Richiede una sessione valida: prima bastava
// conoscere l'URL per spedire email dal dominio KeyPrime.

import { serviceClient } from './_lib/supabase.mjs';
import { requireSession } from './_lib/auth.mjs';
import { email as inviaEmail } from './_lib/notify.mjs';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-kp-token');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Usa POST' });

  let supabase;
  try { supabase = serviceClient(); }
  catch (err) { return res.status(500).json({ error: err.message }); }

  const utente = await requireSession(req, res, supabase);
  if (!utente) return;

  const { to, subject, html, destinatario } = req.body || {};
  if (!subject || !html) {
    return res.status(400).json({ error: 'Servono subject e html' });
  }
  if (!to && !destinatario) {
    return res.status(400).json({ error: 'Serve to oppure destinatario' });
  }
  if (!process.env.RESEND_API_KEY) {
    return res.status(500).json({ error: 'RESEND_API_KEY non configurata' });
  }

  // `destinatario` invece di `to`: il client dice CHI avvisare, non a quale
  // indirizzo. Serve perche' prima il browser si procurava l'email del
  // collega da `team_visibile()` per poterla passare qui, e cosi' un agente
  // loggato si portava in casa i recapiti degli altri solo per far partire
  // una notifica. Qui la sessione e la `service_role` ci sono gia': l'unico
  // posto giusto dove risolvere un nome in un indirizzo e' questo.
  let indirizzo = to || null;
  if (destinatario) {
    try {
      indirizzo = await risolviDestinatario(supabase, destinatario);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
    if (!indirizzo) {
      return res.status(200).json({ success: false, motivo: 'destinatario senza email' });
    }
  }

  const esito = await inviaEmail({ a: indirizzo, oggetto: subject, html });
  if (!esito || esito.error) {
    return res.status(502).json({ error: esito?.error || 'Invio fallito' });
  }
  // La risposta non riporta l'indirizzo: rimandarlo al browser rimetterebbe in
  // circolo il dato che questo endpoint esiste per tenere lato server.
  return res.status(200).json({ success: true });
}

// Da "chi" a "quale indirizzo". Restituisce null quando la persona esiste ma
// non ha un'email in anagrafica — oggi sono 7 su 12, quindi e' il caso normale
// e non un errore.
async function risolviDestinatario(supabase, destinatario) {
  const { username, nome, ruolo } = destinatario;

  // L'amministratore non si cerca in anagrafica: la sua riga non ha un'email
  // (verificato), e prima l'indirizzo stava scritto in `src/App.js`, cioe' nel
  // bundle pubblico che chiunque scarica. Qui vive in una variabile
  // d'ambiente, col vecchio valore come ripiego per non spegnere le notifiche
  // interne finche' la variabile non e' configurata su Vercel.
  if (ruolo === 'admin') {
    return process.env.ADMIN_EMAIL || 'bozzellapellegrino@gmail.com';
  }

  if (!username && !nome) {
    throw new Error('destinatario vuole username, nome oppure ruolo: "admin"');
  }

  const colonna = username ? 'username' : 'nome';
  const valore = username || nome;
  const { data, error } = await supabase
    .from('user_credentials')
    .select('email')
    .eq(colonna, valore)
    .eq('attivo', true)
    .maybeSingle();

  if (error) throw new Error(`destinatario non risolto: ${error.message}`);
  return data?.email || null;
}
