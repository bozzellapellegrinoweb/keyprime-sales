// Prove sulla lettura delle risposte di qualificazione del modulo GHL.
//
// Girano con il test runner di Node, non con quello di CRA: questi file stanno
// fuori da `src/`, e react-scripts si rifiuta di importarli.
//
//   node --test api/ghl/qualifica.test.mjs
//
// Non toccano ne' GHL ne' il database: `aPayload`, `leggiQualifica` e
// `normalizza` sono esportate apposta per poterle provare su schede finte.

import test from 'node:test';
import assert from 'node:assert/strict';

import { aPayload, leggiQualifica, CAMPI_QUALIFICA } from './pull-lead.mjs';
import { normalizza } from './webhook.mjs';

// Una scheda come la manda GHL per il modulo "Form 1 landing keyprime".
const scheda = {
  id: 'abc123',
  firstName: 'Marco',
  lastName: 'Rossi',
  email: 'marco@example.com',
  phone: '+393331234567',
  customFields: [
    { id: '1SPVXxnUSNftnPIw569e', value: 'Acquisto' },
    { id: '5uLV03j5oeargH64XdEz', value: 'Villa' },
    { id: 'Twur6mJcJhCDdEz5AQSB', value: 'Oltre 5M AED' },
    { id: 'HtC3w50cGMIlb4p9i98W', value: 'Subito 1-3 mesi' },
    { id: 'mYKJ5NqenpSmemIs91sn', value: 'Si' },
    { id: 'un_campo_che_non_conosciamo', value: 'Vorrei vedere la vista sul mare' }
  ],
  attributionSource: {
    url: 'https://uae.keyprimere.com/imtiaz-raw-district',
    utmSource: 'facebook'
  }
};

test('la nota dice quale risposta e\' quale', () => {
  const { message } = aPayload(scheda);
  assert.ok(message.includes('Scopo: Acquisto'));
  assert.ok(message.includes('Tipologia: Villa'));
  assert.ok(message.includes('Budget: Oltre 5M AED'));
  assert.ok(message.includes('Tempistica: Subito 1-3 mesi'));
});

test('un "Si" di due caratteri non sparisce piu\'', () => {
  // Il vecchio filtro scartava i valori di 2 caratteri o meno: la risposta
  // obbligatoria "Si" alla domanda sugli UAE si perdeva per strada.
  const { message, investito_uae } = aPayload(scheda);
  assert.equal(investito_uae, 'Si');
  assert.ok(message.includes("Gia' investito negli UAE: Si"));
});

test('un campo che non conosciamo resta, in coda, come testo libero', () => {
  const { message } = aPayload(scheda);
  assert.ok(message.endsWith('Vorrei vedere la vista sul mare'));
});

test('l\'ordine e\' quello del modulo', () => {
  const { message } = aPayload(scheda);
  const posizioni = ['Scopo', 'Tipologia', 'Budget', 'Tempistica', 'Gia\''].map((e) => message.indexOf(e));
  assert.deepEqual(posizioni, [...posizioni].sort((x, y) => x - y));
});

test('la fascia di budget esce in un campo suo', () => {
  assert.equal(aPayload(scheda).budget_fascia, 'Oltre 5M AED');
});

test('il modulo senza risposte non inventa niente', () => {
  const { valori, nota } = leggiQualifica([]);
  assert.equal(nota, null);
  for (const campo of CAMPI_QUALIFICA) assert.equal(valori[campo.chiave], null);
});

test('una scelta multipla diventa una lista leggibile, e si legge anche field_value', () => {
  const { valori, nota } = leggiQualifica([
    { customFieldId: 'Twur6mJcJhCDdEz5AQSB', value: ['1M - 2M AED', '2M - 5M AED'] },
    { id: '5uLV03j5oeargH64XdEz', field_value: 'Appartamento' }
  ]);
  assert.equal(valori.budget, '1M - 2M AED, 2M - 5M AED');
  assert.equal(valori.tipologia, 'Appartamento');
  assert.equal(nota, 'Tipologia: Appartamento \u00b7 Budget: 1M - 2M AED, 2M - 5M AED');
});

test('la landing resta la fonte del progetto', () => {
  assert.equal(aPayload(scheda).progetto, 'Imtiaz Raw District');
});

test('la fascia arriva al webhook e NON diventa un importo', () => {
  // `valore` e `clienti.budget_max` pagano le commissioni: una fascia
  // dichiarata non deve finirci dentro in nessun caso.
  const lead = normalizza(aPayload(scheda));
  assert.equal(lead.budgetFascia, 'Oltre 5M AED');
  assert.equal(lead.budgetMax, null);
  assert.ok(lead.note.startsWith('Scopo: Acquisto'));
  // E l'attribuzione continua a decidere il 60-40.
  assert.equal(lead.canale, 'meta');
});

test('un budget davvero numerico resta un importo', () => {
  const lead = normalizza({ email: 'a@b.it', budget: '1.500.000' });
  assert.equal(lead.budgetMax, 1500000);
  assert.equal(lead.budgetFascia, null);
});
