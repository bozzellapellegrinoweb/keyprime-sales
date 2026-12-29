// Ingresso dei lead da GoHighLevel.
//
// Da configurare in GHL come azione "Webhook" di un workflow:
//   POST https://portal.keyprimere.com/api/ghl/webhook
//   header  x-kp-secret: <GHL_WEBHOOK_SECRET>
//
// Cosa fa, in ordine: riconosce o crea il cliente, apre il lead, lo assegna
// a rotazione, programma il primo follow-up secondo lo SLA e avvisa l'agente.

import { serviceClient } from '../_lib/supabase.mjs';
import { checkSecret } from '../_lib/auth.mjs';
import {
  logSync, ghlConfigured, sendMessage, createOpportunity, assegnaContatto
} from '../_lib/ghl.mjs';
import { push, email, template, templateCliente, riga, APP_URL } from '../_lib/notify.mjs';

// I payload dei workflow GHL non hanno una forma fissa: ogni campo puo'
// arrivare in camelCase, snake_case o annidato sotto "contact".
function pesca(payload, ...chiavi) {
  const fonti = [payload, payload?.contact, payload?.customData, payload?.custom_data].filter(Boolean);
  for (const fonte of fonti) {
    for (const chiave of chiavi) {
      const v = fonte[chiave];
      if (v !== undefined && v !== null && String(v).trim() !== '') return String(v).trim();
    }
  }
  return null;
}

// Esportata per poterla provare senza creare un lead, come `aPayload` in
// pull-lead.mjs.
export function normalizza(payload) {
  const contactId = pesca(payload, 'contact_id', 'contactId', 'id');
  let nome = pesca(payload, 'first_name', 'firstName');
  let cognome = pesca(payload, 'last_name', 'lastName');
  const completo = pesca(payload, 'full_name', 'fullName', 'name', 'contact_name');

  if (!nome && completo) {
    const parti = completo.split(/\s+/);
    nome = parti.shift();
    cognome = cognome || (parti.length ? parti.join(' ') : null);
  }

  const tagsRaw = payload?.tags ?? payload?.contact?.tags;
  const tags = Array.isArray(tagsRaw)
    ? tagsRaw.map(String)
    : (typeof tagsRaw === 'string' ? tagsRaw.split(',').map(t => t.trim()).filter(Boolean) : []);

  const budget = pesca(payload, 'budget', 'budget_max', 'budgetMax');

  // Da dove arriva, davvero. "fonte" da sola dice il tubo (GHL), non la
  // campagna: con le inserzioni attive serve sapere quale annuncio ha prodotto
  // quale lead, altrimenti il budget si decide a sensazione.
  const utmSource = pesca(payload, 'utm_source', 'utmSource');
  const utmMedium = pesca(payload, 'utm_medium', 'utmMedium');
  const canale = (() => {
    const s = (utmSource || '').toLowerCase();
    if (/facebook|instagram|meta|fb|ig/.test(s)) return 'meta';
    if (/google|adwords|gads|youtube/.test(s)) return 'google';
    if (/tiktok/.test(s)) return 'tiktok';
    if (!s) return null;
    return 'altro';
  })();

  return {
    ghlContactId: contactId,
    nome: nome || 'Lead',
    cognome: cognome || '',
    email: pesca(payload, 'email'),
    telefono: pesca(payload, 'phone', 'telefono', 'phone_number'),
    canale,
    campagna: pesca(payload, 'utm_campaign', 'utmCampaign', 'campaign_name', 'campagna'),
    utmSource,
    utmMedium,
    utmContent: pesca(payload, 'utm_content', 'utmContent'),
    utmTerm: pesca(payload, 'utm_term', 'utmTerm'),
    adId: pesca(payload, 'ad_id', 'adId', 'adset_id', 'creative_id'),
    fonte: pesca(payload, 'source', 'fonte', 'utm_source') || 'GHL',
    zona: pesca(payload, 'zona', 'zone', 'area', 'location', 'interesse_zona'),
    progetto: pesca(payload, 'progetto', 'project', 'property', 'immobile'),
    note: pesca(payload, 'message', 'note', 'notes', 'messaggio', 'richiesta'),
    budgetMax: budget && /^[\d.,\s]+$/.test(budget) ? Number(budget.replace(/[.,\s]/g, '')) : null,
    // La fascia dichiarata nel modulo ("Fino a 500K AED", "Oltre 5M AED").
    //
    // Va in una colonna di testo tutta sua e **non** in `valore`: quella
    // colonna viene moltiplicata per `commission_pct` (src/lib/commissioni.js,
    // src/lib/leads.js), quindi una fascia dichiarata da chi non ha ancora
    // comprato niente diventerebbe una commissione inventata. Non e' nemmeno un
    // importo: "Oltre 5M AED" non ha un limite superiore, e inventargliene uno
    // sarebbe un numero finto in un campo che sembra un dato.
    budgetFascia: pesca(payload, 'budget_fascia', 'budgetFascia', 'fascia_budget'),
    // Le altre risposte di qualificazione oggi vivono solo nella nota, gia'
    // etichettata da `leggiQualifica` in pull-lead.mjs. Si leggono qui perche'
    // il payload le porta: il giorno che servono in una colonna, il dato c'e'
    // gia' e non si deve ripassare dal modulo.
    scopo: pesca(payload, 'scopo'),
    tipologiaImmobile: pesca(payload, 'tipologia_immobile', 'tipologiaImmobile'),
    tempistica: pesca(payload, 'tempistica'),
    investitoUae: pesca(payload, 'investito_uae', 'investitoUae'),
    tags
  };
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Usa POST' });

  const auth = checkSecret(req, 'GHL_WEBHOOK_SECRET');
  if (!auth.ok) return res.status(401).json({ error: auth.error });

  let supabase;
  try { supabase = serviceClient(); }
  catch (err) { return res.status(500).json({ error: err.message }); }

  const payload = typeof req.body === 'string' ? safeParse(req.body) : (req.body || {});
  const lead = normalizza(payload);

  if (!lead.email && !lead.telefono && !lead.ghlContactId) {
    await logSync(supabase, {
      direzione: 'in', evento: 'lead', entita: 'contact', esito: 'errore',
      errore: 'Payload senza email, telefono o contact id', payload
    });
    return res.status(400).json({ error: 'Serve almeno email, telefono o contact id' });
  }

  // Un indirizzo dell'agenzia non e' mai un lead.
  //
  // Il 3 dicembre e' nato il lead 78 con nome ed email `info@keyprimere.com`:
  // in GHL risultava creato da `ai-employees`, e per 22 giorni e' rimasto
  // nella coda di un agente vero, contato negli SLA e nei promemoria. Con le
  // campagne attive una prova interna che finisce in coda e' rumore su cui
  // qualcuno perde una telefonata.
  //
  // Si scarta qui e non nel giro, perche' questo e' l'unico posto dove un
  // lead nasce: vale per il pull, per un eventuale webhook GHL e per
  // qualunque altra strada si aggiunga. La sentinella del giro avanza lo
  // stesso (il webhook risponde 200), quindi il contatto non si ripresenta
  // a ogni passata.
  const DOMINIO_AGENZIA = 'keyprimere.com';
  if (lead.email && lead.email.toLowerCase().trim().endsWith('@' + DOMINIO_AGENZIA)) {
    await logSync(supabase, {
      direzione: 'in', evento: 'lead', entita: 'contact', esito: 'scartato',
      errore: `Indirizzo interno (@${DOMINIO_AGENZIA}): non e' un lead`, payload
    });
    return res.status(200).json({ ok: true, scartato: 'indirizzo interno', email: lead.email });
  }

  try {
    // 1. Cliente: prima per id GHL, poi per email, poi per telefono.
    let cliente = await trovaCliente(supabase, lead);

    if (!cliente) {
      const { data, error } = await supabase.from('clienti').insert([{
        nome: lead.nome,
        cognome: lead.cognome,
        email: lead.email,
        telefono: lead.telefono,
        whatsapp: lead.telefono,
        note: lead.note,
        budget_max: lead.budgetMax,
        zone_interesse: lead.zona ? [lead.zona] : null,
        fonte: lead.fonte,
        stato: 'nuovo',
        created_by: 'GHL',
        ghl_contact_id: lead.ghlContactId
      }]).select().single();
      if (error) throw error;
      cliente = data;
    } else if (lead.ghlContactId && !cliente.ghl_contact_id) {
      await supabase.from('clienti').update({ ghl_contact_id: lead.ghlContactId }).eq('id', cliente.id);
    }

    // 2. Niente doppioni: se lo stesso contatto ha gia' un lead aperto creato
    // nell'ultima ora, registro l'evento sul lead esistente e mi fermo.
    const unOraFa = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { data: esistenti } = await supabase
      .from('sales')
      .select('id, progetto, assegnato_a')
      .eq('cliente_id', cliente.id)
      .gte('created_at', unOraFa)
      .limit(1);

    if (esistenti && esistenti.length) {
      const sale = esistenti[0];
      await supabase.from('lead_activities').insert([{
        sale_id: sale.id, tipo: 'note', created_by: 'GHL',
        contenuto: `Nuovo contatto da GHL (${lead.fonte})${lead.note ? `: ${lead.note}` : ''}`
      }]);
      await logSync(supabase, {
        direzione: 'in', evento: 'lead_duplicato', entita: 'contact',
        entita_id: lead.ghlContactId, sale_id: sale.id, cliente_id: cliente.id, payload
      });
      return res.status(200).json({ ok: true, duplicato: true, sale_id: sale.id });
    }

    // 3. Apertura del lead.
    const { data: sale, error: errSale } = await supabase.from('sales').insert([{
      data: new Date().toISOString().split('T')[0],
      developer: 'Da qualificare',
      progetto: lead.progetto || `Richiesta ${lead.fonte}`,
      zona: lead.zona || 'Da definire',
      valore: 0,
      stato: 'lead',
      temperatura: 'hot',
      fonte: lead.fonte,
      note: lead.note,
      budget_dichiarato: lead.budgetFascia,
      cliente_id: cliente.id,
      inserted_by: 'GHL',
      inserted_as: 'admin',
      ghl_contact_id: lead.ghlContactId,
      // Se il lead arriva da una campagna, l'ha pagato l'agenzia: nasce
      // marcato "Lead Ads", che e' quello che fa scattare il 60-40 invece del
      // 70-30. Senza questa riga qualcuno dovrebbe ricordarsi di metterlo a
      // mano su ogni lead, e non succederebbe.
      referente: lead.canale ? 'Lead Ads' : null,
      canale: lead.canale,
      campagna: lead.campagna,
      utm_source: lead.utmSource,
      utm_medium: lead.utmMedium,
      utm_campaign: lead.campagna,
      utm_content: lead.utmContent,
      utm_term: lead.utmTerm,
      ad_id: lead.adId
    }]).select().single();
    if (errSale) throw errSale;

    // 4. Assegnazione a rotazione.
    let agente = null;
    const { data: rr } = await supabase.rpc('app_assign_round_robin', {
      p_sale_id: sale.id, p_eseguito_da: 'webhook GHL'
    });
    if (rr && rr.ok) agente = rr.agente;

    // 5. Primo follow-up entro lo SLA concordato.
    const { data: impostazioni } = await supabase
      .from('app_settings').select('value').eq('key', 'sla').maybeSingle();
    const ore = Number(impostazioni?.value?.primo_contatto_ore ?? 24);
    const scadenza = new Date(Date.now() + ore * 60 * 60 * 1000);

    await supabase.from('follow_ups').insert([{
      sale_id: sale.id,
      cliente_id: cliente.id,
      data_reminder: scadenza.toISOString().split('T')[0],
      ora_reminder: scadenza.toTimeString().slice(0, 5),
      tipo: 'call',
      nota: `Primo contatto lead ${lead.fonte} (SLA ${ore}h)`,
      assegnato_a: agente,
      creato_da: 'sistema'
    }]);

    await supabase.from('sales')
      .update({ prossima_azione_at: scadenza.toISOString() })
      .eq('id', sale.id);

    await supabase.from('lead_activities').insert([{
      sale_id: sale.id, tipo: 'note', created_by: 'GHL',
      contenuto: `Lead entrato da ${lead.fonte}${agente ? ` e assegnato a ${agente}` : ' (nessun agente attivo in rotazione)'}`
    }]);

    // 6. Avviso all'agente: un lead caldo non deve aspettare che qualcuno apra l'app.
    const nominativo = `${cliente.nome} ${cliente.cognome || ''}`.trim();
    let utente = null;

    if (agente) {
      // user_credentials e non la vista team_members: la vista ha un elenco di
      // colonne fisso e non comprende ghl_calendario_url. Qui si gira con la
      // service_role, che la legge senza problemi.
      const { data } = await supabase
        .from('user_credentials')
        .select('username, email, telefono, ghl_calendario_url, ghl_user_id, ghl_pipeline_id, ghl_stadio_iniziale_id')
        .eq('nome', agente).maybeSingle();
      utente = data;

      await push({
        titolo: `Nuovo lead: ${nominativo}`,
        messaggio: `${lead.fonte} • chiamalo entro ${ore}h`,
        url: APP_URL,
        username: utente?.username
      });

      if (utente?.email) {
        await email({
          a: utente.email,
          oggetto: `Nuovo lead assegnato: ${nominativo}`,
          html: template({
            badge: 'Nuovo lead', titolo: nominativo, accento: '#ef4444',
            righe: riga('Fonte', lead.fonte) + riga('Telefono', lead.telefono) +
                   riga('Email', lead.email) + riga('Zona', lead.zona) +
                   riga('Richiesta', lead.note),
            nota: `Primo contatto da fare entro ${ore} ore.`
          })
        });
      }
    } else {
      await push({ titolo: 'Lead non assegnato', messaggio: `${lead.fonte}: nessun agente attivo in rotazione`, url: APP_URL });
    }

    // 6-bis. Il lead prende posto nella pipeline dell'agente, nello stadio
    // "Da contattare", e il contatto GHL passa in carico a lui.
    //
    // Senza questo l'agente apre GHL e non vede niente: gira con
    // assignedDataOnly, quindi un contatto non assegnato per lui non esiste.
    if (agente && lead.ghlContactId && ghlConfigured()) {
      if (utente?.ghl_user_id) {
        try {
          await assegnaContatto(lead.ghlContactId, utente.ghl_user_id);
        } catch (err) {
          await logSync(supabase, {
            direzione: 'out', evento: 'assegna_contatto', entita: 'contact',
            entita_id: lead.ghlContactId, sale_id: sale.id,
            esito: 'errore', errore: err.message.slice(0, 400)
          });
        }
      }

      if (utente?.ghl_pipeline_id && utente?.ghl_stadio_iniziale_id) {
        try {
          const opp = await createOpportunity({
            pipelineId: utente.ghl_pipeline_id,
            pipelineStageId: utente.ghl_stadio_iniziale_id,
            nome: `${nominativo} — ${sale.progetto}`,
            contactId: lead.ghlContactId,
            // Il titolare della scheda: senza, l'agente compare solo come
            // follower e i filtri per titolare non lo trovano.
            assignedTo: utente.ghl_user_id,
            valore: 0
          });
          const oppId = opp?.opportunity?.id || opp?.id || null;
          if (oppId) await supabase.from('sales').update({ ghl_opportunity_id: oppId }).eq('id', sale.id);
        } catch (err) {
          await logSync(supabase, {
            direzione: 'out', evento: 'crea_opportunita', entita: 'opportunity',
            sale_id: sale.id, esito: 'errore', errore: err.message.slice(0, 400)
          });
        }
      }
    }

    // 7. Conferma al lead.
    //
    // Chi lascia i dati su un'inserzione e poi non riceve niente pensa di aver
    // sbagliato qualcosa, e intanto compila il modulo del concorrente. Questa
    // email parte entro pochi secondi, dice chi lo chiamera' e gli lascia in
    // mano il link del calendario di quell'agente: se ha fretta prenota da
    // solo invece di aspettare.
    //
    // Il testo sta qui e non in un workflow GHL perche' l'API dei workflow non
    // e' abilitata su questo sotto-account: cosi' e' versionato e si prova
    // prima di pubblicarlo. La SPEDIZIONE invece passa da GHL, non da Resend.
    //
    // Non e' un dettaglio di gusto: le mail ai lead sono tante e crescono con
    // le campagne, mentre quelle interne al team sono poche e fisse. Resend
    // resta per il portale (avvisi agli agenti, promemoria); verso i clienti
    // si spedisce dal dominio mail.keyprimere.com gia' verificato in GHL, dove
    // il volume costa molto meno e la mail resta attaccata alla conversazione
    // del contatto, cosi' una risposta non si perde.
    // Una ricevuta GHL la manda gia' per conto suo sui lead che arrivano dal
    // modulo ("Abbiamo ricevuto la tua richiesta. Un consulente ti contattera'
    // a breve."): verificato in `search-conversation`, parte da marzo. Due
    // ricevute di fila sembrano un errore, non due attenzioni.
    //
    // Quindi quando un agente c'e' questa email NON e' una ricevuta: dice le
    // due cose che quella generica non sa — CHI chiama ed ENTRO QUANDO — e
    // lascia in mano il calendario di quell'agente. Le due si leggono bene
    // anche una dopo l'altra, e se un giorno si spegne quella di GHL questa
    // sta in piedi da sola.
    //
    // Senza agente assegnato invece la ricevuta serve, e resta com'era: in quel
    // caso puo' essere l'unica mail che il lead riceve, perche' la rotazione
    // non ha trovato nessuno e non e' detto che il lead venga da un modulo GHL.
    if (lead.email) {
      const nomeLead = (cliente.nome || '').trim() || 'ciao';
      const link = utente?.ghl_calendario_url || null;
      const suZona = lead.zona ? ` su <strong>${lead.zona}</strong>` : '';

      // Il WhatsApp e' quello dell'agente assegnato, da user_credentials: senza
      // numero il pulsante non compare, meglio niente che un numero sbagliato.
      const numeroWa = String(utente?.telefono || '').replace(/\D/g, '');
      const whatsapp = agente && numeroWa
        ? `<p style="margin:18px 0 0"><a href="https://wa.me/${numeroWa}?text=${encodeURIComponent(`Ciao ${agente.split(' ')[0]}, ho compilato il modulo KeyPrime e vorrei parlare con te.`)}" style="display:inline-block;background:#0f7a3d;color:#ffffff;text-decoration:none;font-weight:600;padding:12px 20px;border-radius:8px">Scrivi a ${agente.split(' ')[0]} su WhatsApp</a></p>`
        : '';

      const corpo = agente
        ? `<p style="margin:0 0 14px">Della tua richiesta${suZona} si occupa <strong>${agente}</strong>: ti chiama entro ${ore} ore al numero che ci hai lasciato.</p>
           ${link ? `<p style="margin:0">Se preferisci scegliere tu quando sentirvi, puoi fissare una call di 30 minuti quando ti è comodo.</p>` : ''}${whatsapp}`
        : `<p style="margin:0 0 14px">Grazie per averci scritto: abbiamo ricevuto la tua richiesta${suZona}.</p>
           <p style="margin:0">Un nostro consulente ti contatterà a breve al numero che ci hai lasciato.</p>`;

      const oggetto = agente
        ? `Ti chiama ${agente} entro ${ore} ore — KeyPrime Real Estate`
        : 'Abbiamo ricevuto la tua richiesta — KeyPrime Real Estate';

      const html = templateCliente({
        titolo: agente ? `Ciao ${nomeLead}, se ne occupa ${agente}.` : `Ciao ${nomeLead}, ci siamo.`,
        corpo,
        azione: link ? 'Prenota la tua call' : null,
        urlAzione: link,
        poscritto: 'Se nel frattempo vuoi aggiungere qualcosa, rispondi pure a questa email: la leggiamo noi.'
      });

      let spedita = false;
      if (lead.ghlContactId && ghlConfigured()) {
        try {
          await sendMessage({ tipo: 'Email', contactId: lead.ghlContactId, oggetto, html });
          spedita = true;
        } catch (err) {
          await logSync(supabase, {
            direzione: 'out', evento: 'conferma_lead', entita: 'contact',
            entita_id: lead.ghlContactId, sale_id: sale.id,
            esito: 'errore', errore: err.message.slice(0, 400)
          });
        }
      }

      // Resend solo se GHL non ha potuto: un lead che non riceve conferma e'
      // un lead che pensa di aver sbagliato qualcosa. Meglio pagare una mail
      // che perderlo. Resta un ripiego, e nel log si vede quando scatta.
      if (!spedita) {
        await email({ a: lead.email, oggetto, html });
        await logSync(supabase, {
          direzione: 'out', evento: 'conferma_lead_ripiego_resend', entita: 'contact',
          entita_id: lead.ghlContactId, sale_id: sale.id
        });
      }
    }

    await logSync(supabase, {
      direzione: 'in', evento: 'lead_creato', entita: 'contact',
      entita_id: lead.ghlContactId, sale_id: sale.id, cliente_id: cliente.id, payload
    });

    return res.status(200).json({ ok: true, sale_id: sale.id, cliente_id: cliente.id, assegnato_a: agente });
  } catch (err) {
    console.error('Webhook GHL:', err);
    await logSync(supabase, {
      direzione: 'in', evento: 'lead', entita: 'contact', entita_id: lead.ghlContactId,
      esito: 'errore', errore: err.message, payload
    });
    return res.status(500).json({ error: err.message });
  }
}

async function trovaCliente(supabase, lead) {
  if (lead.ghlContactId) {
    const { data } = await supabase.from('clienti').select('*').eq('ghl_contact_id', lead.ghlContactId).maybeSingle();
    if (data) return data;
  }
  if (lead.email) {
    const { data } = await supabase.from('clienti').select('*').ilike('email', lead.email).limit(1);
    if (data && data.length) return data[0];
  }
  if (lead.telefono) {
    const cifre = lead.telefono.replace(/\D/g, '').slice(-9);
    if (cifre.length >= 6) {
      const { data } = await supabase.from('clienti').select('*').ilike('telefono', `%${cifre}%`).limit(1);
      if (data && data.length) return data[0];
    }
  }
  return null;
}

function safeParse(s) { try { return JSON.parse(s); } catch { return {}; } }
