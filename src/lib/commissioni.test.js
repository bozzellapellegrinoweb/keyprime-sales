// Le regole di commissione sono gia' state sbagliate due volte, e ogni volta
// se ne e' accorto Pellegrino guardando i conti, non il codice. Questi casi
// sono quelli reali discussi con lui: se qualcuno cambia una percentuale,
// qui si rompe qualcosa prima che arrivi in produzione.

import {
  percentualeAgente,
  ripartizione,
  QUOTA_SEGNALATORE,
  REFERENTE_LEAD_ADS
} from './commissioni';

const giovanni = { ruolo: 'agente_admin' };          // socio che vende
const agente = { ruolo: 'agente', commission_pct: null };   // agente standard, 70%

// Portside: 1.169.000 al 5% = 58.450 di commissione.
const portside = { valore: 1169000, commission_pct: 5, agente: 'Giovanni Aguit', referente: 'Pellegrino' };

describe('quota dell’agente', () => {
  test('socio su lead di Pellegrino: quota societaria del 30%', () => {
    expect(percentualeAgente({ referente: 'Pellegrino' }, giovanni)).toBe(30);
  });

  test('socio su lead propria: 70%', () => {
    expect(percentualeAgente({ referente: 'Giovanni' }, giovanni)).toBe(70);
  });

  test('agente standard senza segnalatore: 70%', () => {
    expect(percentualeAgente({ referente: 'Pellegrino' }, agente)).toBe(70);
  });

  test('il segnalatore si toglie a monte, non solo a KeyPrime', () => {
    // 70% applicato al 70% che resta dopo il segnalatore.
    expect(percentualeAgente({ referente: 'Pellegrino', segnalatore: 'Edoardo' }, agente)).toBe(49);
    // Stessa logica per il socio: 30% del resto.
    expect(percentualeAgente({ referente: 'Pellegrino', segnalatore: 'Edoardo' }, giovanni)).toBe(21);
  });

  test('lead comprata dall’agenzia: 60% a chiunque chiuda, socio compreso', () => {
    expect(percentualeAgente({ referente: REFERENTE_LEAD_ADS }, agente)).toBe(60);
    expect(percentualeAgente({ referente: REFERENTE_LEAD_ADS }, giovanni)).toBe(60);
  });

  test('lead dell’agenzia con segnalatore: 60% del resto', () => {
    expect(percentualeAgente({ referente: REFERENTE_LEAD_ADS, segnalatore: 'Edoardo' }, agente)).toBe(42);
  });

  test('una percentuale personalizzata vince sul 70 standard', () => {
    expect(percentualeAgente({ referente: 'Pellegrino' }, { ruolo: 'agente', commission_pct: 50 })).toBe(50);
  });

  test('commission_pct a zero vale zero, non il default', () => {
    // Caso reale in anagrafica: uno zero non e' un valore mancante.
    expect(percentualeAgente({ referente: 'Pellegrino' }, { ruolo: 'agente', commission_pct: 0 })).toBe(0);
  });
});

describe('il conto deve chiudere', () => {
  const casi = [
    ['socio, lead di Pellegrino', portside, giovanni],
    ['socio, con segnalatore', { ...portside, segnalatore: 'Edoardo' }, giovanni],
    ['agente standard', { ...portside, agente: 'Domenico Calderone' }, agente],
    ['agente standard con segnalatore', { ...portside, agente: 'Domenico Calderone', segnalatore: 'Edoardo' }, agente],
    ['lead dell’agenzia', { ...portside, referente: REFERENTE_LEAD_ADS }, agente],
    ['lead dell’agenzia, chiude il socio', { ...portside, referente: REFERENTE_LEAD_ADS }, giovanni]
  ];

  test.each(casi)('%s: le tre voci sommano al totale', (_nome, lead, utente) => {
    const { totale, segnalatore, agente: quotaAgente, keyprime } = ripartizione(lead, utente);
    expect(segnalatore + quotaAgente + keyprime).toBeCloseTo(totale, 6);
  });

  test.each(casi)('%s: a KeyPrime non resta mai un importo negativo', (_nome, lead, utente) => {
    expect(ripartizione(lead, utente).keyprime).toBeGreaterThanOrEqual(0);
  });

  test('Portside con Edoardo, gli importi concordati', () => {
    const r = ripartizione({ ...portside, segnalatore: 'Edoardo' }, giovanni);
    expect(r.totale).toBeCloseTo(58450, 2);
    expect(r.segnalatore).toBeCloseTo(17535, 2);      // Edoardo, 30% del totale
    expect(r.agente).toBeCloseTo(12274.5, 2);          // Giovanni, 30% del resto
    expect(r.keyprime).toBeCloseTo(28640.5, 2);        // Pellegrino, 70% del resto
  });

  test('il segnalatore prende sempre il 30% del totale, non del resto', () => {
    const r = ripartizione({ ...portside, segnalatore: 'Edoardo' }, giovanni);
    expect(r.segnalatore).toBeCloseTo(r.totale * QUOTA_SEGNALATORE / 100, 6);
  });

  test('senza agente la commissione resta tutta a KeyPrime', () => {
    const r = ripartizione({ valore: 1000000, commission_pct: 5, referente: 'Pellegrino' }, null);
    expect(r.agente).toBe(0);
    expect(r.keyprime).toBeCloseTo(50000, 2);
  });
});
