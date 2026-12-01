import { AstaInfrasettimanaleConfig, MomentoSettimanale } from './models';

const MINUTI_SETTIMANA = 7 * 24 * 60;

/** Le 4 fasi del ciclo, più "disabilitata" quando l'admin ha spento il prossimo ciclo */
export type FaseInfrasettimanale =
  | 'disabilitata'
  | 'chiamata'
  | 'soloRilanci'
  | 'buste'
  | 'assegnazione';

const GIORNI_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Giorno (0=domenica…6=sabato, come Date.getDay()) e minuti dalla mezzanotte,
 * nel fuso Europe/Rome — indipendente dal fuso del dispositivo/server, unico
 * modo affidabile per leggere data/ora locale di un altro fuso in JS senza
 * librerie esterne (si formattano le parti nel fuso voluto e si ricompongono).
 */
function componentiRoma(now: Date): { giorno: number; minutiNelGiorno: number } {
  const parti = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Rome',
    weekday: 'short',
    hour: 'numeric',
    minute: 'numeric',
    hour12: false,
  }).formatToParts(now);

  const weekday = parti.find((p) => p.type === 'weekday')!.value;
  // Intl con hour12:false può restituire "24" per la mezzanotte invece di "0"
  const ora = Number(parti.find((p) => p.type === 'hour')!.value) % 24;
  const minuto = Number(parti.find((p) => p.type === 'minute')!.value);

  return { giorno: GIORNI_EN.indexOf(weekday), minutiNelGiorno: ora * 60 + minuto };
}

/** Minuti trascorsi dall'inizio della settimana (domenica 00:00) fino a questo momento, fuso Europe/Rome */
function minutoDellaSettimana(now: Date): number {
  const { giorno, minutiNelGiorno } = componentiRoma(now);
  return giorno * 24 * 60 + minutiNelGiorno;
}

/**
 * L'ora segnata dagli orologi di Roma in quell'istante, espressa in minuti
 * come se fosse UTC: serve a confrontare due istanti distanti giorni senza che
 * il cambio ora legale/solare nel mezzo sposti il risultato di un'ora.
 */
function minutiOrologioRoma(istante: Date): number {
  const parti = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Rome',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    hour12: false,
  }).formatToParts(istante);
  const valore = (tipo: Intl.DateTimeFormatPartTypes) =>
    Number(parti.find((p) => p.type === tipo)!.value);

  return (
    Date.UTC(
      valore('year'),
      valore('month') - 1,
      valore('day'),
      valore('hour') % 24,
      valore('minute'),
    ) / 60_000
  );
}

/** Stesso calcolo, ma per un confine configurato (giorno + "HH:mm") invece che per un istante reale */
function minutoDelConfine(momento: MomentoSettimanale): number {
  const [ore, minuti] = momento.ora.split(':').map(Number);
  return momento.giorno * 24 * 60 + ore * 60 + (minuti || 0);
}

/**
 * Fase corrente del ciclo di asta infrasettimanale, dati la configurazione e
 * l'istante attuale. Le 4 fasi si susseguono in un'unica settimana (chiamata
 * → solo rilanci → buste → assegnazione); "assegnazione" dura fino alla
 * chiamata della settimana SUCCESSIVA, quindi cattura anche i minuti prima
 * del primo confine (avvolgimento di fine settimana).
 */
export function calcolaFaseInfrasettimanale(
  config: AstaInfrasettimanaleConfig | undefined,
  now: Date,
): FaseInfrasettimanale {
  if (!config || !config.abilitata) {
    return 'disabilitata';
  }

  const adesso = minutoDellaSettimana(now);
  const inizioChiamata = minutoDelConfine(config.inizioChiamata);
  const inizioSoloRilanci = minutoDelConfine(config.inizioSoloRilanci);
  const inizioBuste = minutoDelConfine(config.inizioBuste);
  const inizioAssegnazione = minutoDelConfine(config.inizioAssegnazione);

  if (adesso >= inizioChiamata && adesso < inizioSoloRilanci) {
    return 'chiamata';
  }
  if (adesso >= inizioSoloRilanci && adesso < inizioBuste) {
    return 'soloRilanci';
  }
  if (adesso >= inizioBuste && adesso < inizioAssegnazione) {
    return 'buste';
  }
  // adesso >= inizioAssegnazione, oppure prima di inizioChiamata: stessa fase,
  // solo "srotolata" sull'altro lato del confine di fine settimana
  return 'assegnazione';
}

/**
 * true se un'asta ancora aperta appartiene a un ciclo ormai superato: l'admin
 * non l'ha confermata prima che iniziasse la chiamata successiva. Va solo
 * assegnata o chiusa — niente più rilanci né buste. Con il ciclo disabilitato
 * vale per ogni asta aperta, dato che non c'è più una fase in cui gestirla.
 *
 * `chiamataIl` assente = serverTimestamp non ancora risolto, quindi asta
 * appena creata.
 */
export function eAstaInSospeso(
  config: AstaInfrasettimanaleConfig | undefined,
  chiamataIl: Date | null | undefined,
  now: Date,
): boolean {
  if (!config || !chiamataIl) {
    return false;
  }
  if (!config.abilitata) {
    return true;
  }
  const minutiDaInizioCiclo =
    (minutoDellaSettimana(now) - minutoDelConfine(config.inizioChiamata) + MINUTI_SETTIMANA) %
    MINUTI_SETTIMANA;
  const inizioCiclo = minutiOrologioRoma(now) - minutiDaInizioCiclo;

  return minutiOrologioRoma(chiamataIl) < inizioCiclo;
}

/** Fase corrente, più quando finisce e quale fase segue — per mostrarlo in UI (vedi asta-infrasettimanale-page.ts) */
export interface InfoFaseInfrasettimanale {
  fase: FaseInfrasettimanale;
  /** Il momento in cui questa fase termina (= inizio della fase successiva); assente se "disabilitata" */
  fine?: MomentoSettimanale;
  /** La fase che segue; assente se "disabilitata" */
  faseSuccessiva?: FaseInfrasettimanale;
}

/** I 4 campi di AstaInfrasettimanaleConfig che contengono un MomentoSettimanale (esclude "abilitata") */
type ChiaveConfine = 'inizioChiamata' | 'inizioSoloRilanci' | 'inizioBuste' | 'inizioAssegnazione';

/** Per ogni fase, dove trovare il proprio confine di fine e qual è la fase successiva */
const CONFINE_SUCCESSIVO: Record<
  Exclude<FaseInfrasettimanale, 'disabilitata'>,
  { chiave: ChiaveConfine; prossima: FaseInfrasettimanale }
> = {
  chiamata: { chiave: 'inizioSoloRilanci', prossima: 'soloRilanci' },
  soloRilanci: { chiave: 'inizioBuste', prossima: 'buste' },
  buste: { chiave: 'inizioAssegnazione', prossima: 'assegnazione' },
  assegnazione: { chiave: 'inizioChiamata', prossima: 'chiamata' },
};

export function calcolaInfoFaseInfrasettimanale(
  config: AstaInfrasettimanaleConfig | undefined,
  now: Date,
): InfoFaseInfrasettimanale {
  const fase = calcolaFaseInfrasettimanale(config, now);
  if (!config || fase === 'disabilitata') {
    return { fase };
  }
  const { chiave, prossima } = CONFINE_SUCCESSIVO[fase];
  return { fase, fine: config[chiave], faseSuccessiva: prossima };
}
