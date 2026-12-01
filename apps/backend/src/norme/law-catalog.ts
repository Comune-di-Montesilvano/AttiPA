// Solo `import type`: il file gira anche con `node` (scripts/verify-law-catalog.ts) senza build.
import type { EnteTipo, LawArea, LawCatalogEntry } from '@attipa/shared-types';

/**
 * Catalogo delle leggi statali vigenti utili agli enti locali (spec catalogo-leggi §4).
 * Regole: un decreto-legge punta al DL (Normattiva vi riporta la conversione); niente atti solo
 * modificativi; niente DM e DPCM (URN con l'emanante, non `urn:nir:stato:`). `enti` = tipi di ente per
 * cui la legge è di base e si scarica in automatico; le altre restano scaricabili a richiesta.
 * Ogni URN si verifica con `node scripts/verify-law-catalog.ts` (esito in docs/catalogo-leggi-verifica.md).
 */

const TUTTI: EnteTipo[] = ['comune', 'provincia', 'citta_metropolitana', 'unione_comuni'];
const COMUNI: EnteTipo[] = ['comune', 'unione_comuni'];
const COMUNI_CM: EnteTipo[] = ['comune', 'unione_comuni', 'citta_metropolitana'];
const AREA_VASTA: EnteTipo[] = ['provincia', 'citta_metropolitana'];
const SOLO_COMUNE: EnteTipo[] = ['comune'];

function law(key: string, urn: string, estremi: string, titolo: string, aree: LawArea[], enti: EnteTipo[] = TUTTI): LawCatalogEntry {
  return { key, urn, estremi, titolo, aree, enti };
}

const L = 'urn:nir:stato:legge:';
const DLGS = 'urn:nir:stato:decreto.legislativo:';
const DL = 'urn:nir:stato:decreto.legge:';
const DPR = 'urn:nir:stato:decreto.del.presidente.della.repubblica:';
const RD = 'urn:nir:stato:regio.decreto:';

export const LAW_CATALOG: readonly LawCatalogEntry[] = [
  // Ordinamento
  law('tuel', `${DLGS}2000-08-18;267`, 'D.Lgs. 267/2000', 'Testo unico delle leggi sull\'ordinamento degli enti locali (TUEL)', ['ordinamento', 'contabilita']),
  law('l-56-2014', `${L}2014-04-07;56`, 'L. 56/2014', 'Città metropolitane, province, unioni e fusioni di comuni (Delrio)', ['ordinamento']),
  law('l-131-2003', `${L}2003-06-05;131`, 'L. 131/2003', 'Adeguamento dell\'ordinamento alla riforma del Titolo V (La Loggia)', ['ordinamento']),
  law('codice-civile', `${RD}1942-03-16;262`, 'R.D. 262/1942', 'Codice civile', ['ordinamento', 'contratti', 'patrimonio']),
  law('l-150-2000', `${L}2000-06-07;150`, 'L. 150/2000', 'Attività di informazione e comunicazione delle pubbliche amministrazioni', ['ordinamento']),
  law('dlgs-235-2012', `${DLGS}2012-12-31;235`, 'D.Lgs. 235/2012', 'Incandidabilità e divieto di ricoprire cariche elettive (Severino)', ['ordinamento', 'elezioni']),
  law('dlgs-104-2010', `${DLGS}2010-07-02;104`, 'D.Lgs. 104/2010', 'Codice del processo amministrativo', ['procedimento']),

  // Procedimento
  law('l-241-1990', `${L}1990-08-07;241`, 'L. 241/1990', 'Procedimento amministrativo e diritto di accesso', ['procedimento']),
  law('dpr-445-2000', `${DPR}2000-12-28;445`, 'D.P.R. 445/2000', 'Testo unico sulla documentazione amministrativa', ['procedimento', 'digitale']),
  law('l-689-1981', `${L}1981-11-24;689`, 'L. 689/1981', 'Modifiche al sistema penale: sanzioni amministrative', ['procedimento', 'polizia']),
  law('dpr-1199-1971', `${DPR}1971-11-24;1199`, 'D.P.R. 1199/1971', 'Semplificazione dei procedimenti in materia di ricorsi amministrativi', ['procedimento']),
  law('dpr-184-2006', `${DPR}2006-04-12;184`, 'D.P.R. 184/2006', 'Regolamento sull\'accesso ai documenti amministrativi', ['procedimento']),

  // Contabilità e bilancio
  law('dlgs-118-2011', `${DLGS}2011-06-23;118`, 'D.Lgs. 118/2011', 'Armonizzazione dei sistemi contabili e degli schemi di bilancio', ['contabilita']),
  law('l-243-2012', `${L}2012-12-24;243`, 'L. 243/2012', 'Equilibrio dei bilanci (art. 81, sesto comma, Cost.)', ['contabilita']),
  law('l-196-2009', `${L}2009-12-31;196`, 'L. 196/2009', 'Legge di contabilità e finanza pubblica', ['contabilita']),
  law('dlgs-149-2011', `${DLGS}2011-09-06;149`, 'D.Lgs. 149/2011', 'Meccanismi sanzionatori e premiali, relazione di fine mandato', ['contabilita']),
  law('dl-174-2012', `${DL}2012-10-10;174`, 'D.L. 174/2012', 'Finanza e funzionamento degli enti territoriali, controlli interni', ['contabilita']),
  law('dlgs-231-2002', `${DLGS}2002-10-09;231`, 'D.Lgs. 231/2002', 'Ritardi di pagamento nelle transazioni commerciali', ['contabilita', 'contratti']),
  law('dl-78-2010', `${DL}2010-05-31;78`, 'D.L. 78/2010', 'Stabilizzazione finanziaria e competitività economica', ['contabilita', 'personale']),
  law('dl-35-2013', `${DL}2013-04-08;35`, 'D.L. 35/2013', 'Pagamento dei debiti scaduti della pubblica amministrazione', ['contabilita']),
  law('l-20-1994', `${L}1994-01-14;20`, 'L. 20/1994', 'Giurisdizione e controllo della Corte dei conti', ['contabilita']),
  law('dlgs-174-2016', `${DLGS}2016-08-26;174`, 'D.Lgs. 174/2016', 'Codice di giustizia contabile', ['contabilita']),
  law('rd-2440-1923', `${RD}1923-11-18;2440`, 'R.D. 2440/1923', 'Amministrazione del patrimonio e contabilità generale dello Stato', ['contabilita', 'patrimonio']),

  // Personale
  law('dlgs-165-2001', `${DLGS}2001-03-30;165`, 'D.Lgs. 165/2001', 'Norme generali sull\'ordinamento del lavoro alle dipendenze delle PA', ['personale']),
  law('dlgs-150-2009', `${DLGS}2009-10-27;150`, 'D.Lgs. 150/2009', 'Produttività, efficienza e trasparenza delle PA (performance)', ['personale']),
  law('dpr-62-2013', `${DPR}2013-04-16;62`, 'D.P.R. 62/2013', 'Codice di comportamento dei dipendenti pubblici', ['personale', 'trasparenza']),
  law('dl-80-2021', `${DL}2021-06-09;80`, 'D.L. 80/2021', 'Rafforzamento della capacità amministrativa delle PA (PIAO)', ['personale']),
  law('dlgs-81-2008', `${DLGS}2008-04-09;81`, 'D.Lgs. 81/2008', 'Tutela della salute e della sicurezza nei luoghi di lavoro', ['personale']),
  law('dpr-487-1994', `${DPR}1994-05-09;487`, 'D.P.R. 487/1994', 'Accesso agli impieghi nelle pubbliche amministrazioni (concorsi)', ['personale']),
  law('l-300-1970', `${L}1970-05-20;300`, 'L. 300/1970', 'Statuto dei lavoratori', ['personale']),
  law('dlgs-81-2015', `${DLGS}2015-06-15;81`, 'D.Lgs. 81/2015', 'Disciplina organica dei contratti di lavoro', ['personale']),
  law('dlgs-66-2003', `${DLGS}2003-04-08;66`, 'D.Lgs. 66/2003', 'Organizzazione dell\'orario di lavoro', ['personale']),
  law('dlgs-151-2001', `${DLGS}2001-03-26;151`, 'D.Lgs. 151/2001', 'Testo unico a tutela della maternità e della paternità', ['personale']),
  law('l-68-1999', `${L}1999-03-12;68`, 'L. 68/1999', 'Diritto al lavoro dei disabili', ['personale']),
  law('dlgs-198-2006', `${DLGS}2006-04-11;198`, 'D.Lgs. 198/2006', 'Codice delle pari opportunità tra uomo e donna', ['personale']),
  law('dl-90-2014', `${DL}2014-06-24;90`, 'D.L. 90/2014', 'Semplificazione, trasparenza ed efficienza degli uffici giudiziari e PA', ['personale']),
  law('dl-34-2019', `${DL}2019-04-30;34`, 'D.L. 34/2019', 'Crescita economica (capacità assunzionale degli enti, art. 33)', ['personale']),
  law('dl-44-2023', `${DL}2023-04-22;44`, 'D.L. 44/2023', 'Rafforzamento della capacità amministrativa delle PA', ['personale']),

  // Contratti pubblici
  law('dlgs-36-2023', `${DLGS}2023-03-31;36`, 'D.Lgs. 36/2023', 'Codice dei contratti pubblici', ['contratti']),
  law('l-136-2010', `${L}2010-08-13;136`, 'L. 136/2010', 'Piano antimafia e tracciabilità dei flussi finanziari', ['contratti']),
  law('dlgs-159-2011', `${DLGS}2011-09-06;159`, 'D.Lgs. 159/2011', 'Codice delle leggi antimafia e delle misure di prevenzione', ['contratti']),
  law('dl-76-2020', `${DL}2020-07-16;76`, 'D.L. 76/2020', 'Misure urgenti per la semplificazione e l\'innovazione digitale', ['contratti', 'digitale']),
  law('dl-77-2021', `${DL}2021-05-31;77`, 'D.L. 77/2021', 'Governance del PNRR e semplificazioni', ['contratti']),
  law('dl-52-2012', `${DL}2012-05-07;52`, 'D.L. 52/2012', 'Razionalizzazione della spesa pubblica (spending review)', ['contratti']),
  law('dl-95-2012', `${DL}2012-07-06;95`, 'D.L. 95/2012', 'Revisione della spesa pubblica (acquisti tramite Consip)', ['contratti', 'contabilita']),
  law('l-488-1999', `${L}1999-12-23;488`, 'L. 488/1999', 'Legge finanziaria 2000 (convenzioni Consip, art. 26)', ['contratti']),

  // Trasparenza e anticorruzione
  law('l-190-2012', `${L}2012-11-06;190`, 'L. 190/2012', 'Prevenzione e repressione della corruzione', ['trasparenza']),
  law('dlgs-33-2013', `${DLGS}2013-03-14;33`, 'D.Lgs. 33/2013', 'Obblighi di pubblicità, trasparenza e diffusione di informazioni', ['trasparenza']),
  law('dlgs-39-2013', `${DLGS}2013-04-08;39`, 'D.Lgs. 39/2013', 'Inconferibilità e incompatibilità di incarichi presso le PA', ['trasparenza']),
  law('dlgs-24-2023', `${DLGS}2023-03-10;24`, 'D.Lgs. 24/2023', 'Protezione delle persone che segnalano violazioni (whistleblowing)', ['trasparenza']),

  // Digitale e privacy
  law('dlgs-82-2005', `${DLGS}2005-03-07;82`, 'D.Lgs. 82/2005', 'Codice dell\'amministrazione digitale (CAD)', ['digitale']),
  law('dlgs-196-2003', `${DLGS}2003-06-30;196`, 'D.Lgs. 196/2003', 'Codice in materia di protezione dei dati personali', ['digitale']),
  law('dlgs-36-2006', `${DLGS}2006-01-24;36`, 'D.Lgs. 36/2006', 'Apertura dei dati e riutilizzo dell\'informazione del settore pubblico', ['digitale']),
  law('dpr-68-2005', `${DPR}2005-02-11;68`, 'D.P.R. 68/2005', 'Utilizzo della posta elettronica certificata', ['digitale']),

  // Tributi ed entrate
  law('dlgs-446-1997', `${DLGS}1997-12-15;446`, 'D.Lgs. 446/1997', 'IRAP e potestà regolamentare degli enti locali sulle entrate', ['tributi']),
  law('l-160-2019', `${L}2019-12-27;160`, 'L. 160/2019', 'Bilancio 2020: IMU, canone unico patrimoniale, riscossione', ['tributi', 'contabilita']),
  law('l-147-2013', `${L}2013-12-27;147`, 'L. 147/2013', 'Stabilità 2014: TARI e IUC', ['tributi'], COMUNI_CM),
  law('l-296-2006', `${L}2006-12-27;296`, 'L. 296/2006', 'Finanziaria 2007: accertamento e rimborsi dei tributi locali', ['tributi']),
  law('dlgs-504-1992', `${DLGS}1992-12-30;504`, 'D.Lgs. 504/1992', 'Riordino della finanza territoriale (TEFA, art. 19)', ['tributi']),
  law('l-212-2000', `${L}2000-07-27;212`, 'L. 212/2000', 'Statuto dei diritti del contribuente', ['tributi']),
  law('dlgs-33-2025', `${DLGS}2025-03-24;33`, 'D.Lgs. 33/2025', 'Testo unico versamenti e riscossione', ['tributi']),
  law('rd-639-1910', `${RD}1910-04-14;639`, 'R.D. 639/1910', 'Riscossione delle entrate patrimoniali dello Stato (ingiunzione)', ['tributi']),
  law('dlgs-472-1997', `${DLGS}1997-12-18;472`, 'D.Lgs. 472/1997', 'Sanzioni amministrative per le violazioni tributarie', ['tributi']),
  law('dlgs-23-2011', `${DLGS}2011-03-14;23`, 'D.Lgs. 23/2011', 'Federalismo fiscale municipale (imposta di soggiorno)', ['tributi'], COMUNI),
  law('dlgs-68-2011', `${DLGS}2011-05-06;68`, 'D.Lgs. 68/2011', 'Autonomia di entrata di regioni e province (IPT, RC auto)', ['tributi'], AREA_VASTA),
  law('dlgs-360-1998', `${DLGS}1998-09-28;360`, 'D.Lgs. 360/1998', 'Addizionale comunale all\'IRPEF', ['tributi'], SOLO_COMUNE),

  // Urbanistica ed edilizia
  law('dpr-380-2001', `${DPR}2001-06-06;380`, 'D.P.R. 380/2001', 'Testo unico dell\'edilizia', ['urbanistica'], COMUNI_CM),
  law('l-1150-1942', `${L}1942-08-17;1150`, 'L. 1150/1942', 'Legge urbanistica', ['urbanistica'], COMUNI_CM),
  law('dpr-327-2001', `${DPR}2001-06-08;327`, 'D.P.R. 327/2001', 'Testo unico sulle espropriazioni per pubblica utilità', ['urbanistica', 'patrimonio']),
  law('dpr-31-2017', `${DPR}2017-02-13;31`, 'D.P.R. 31/2017', 'Interventi esclusi o con autorizzazione paesaggistica semplificata', ['urbanistica'], COMUNI_CM),

  // Ambiente
  law('dlgs-152-2006', `${DLGS}2006-04-03;152`, 'D.Lgs. 152/2006', 'Norme in materia ambientale (codice dell\'ambiente)', ['ambiente']),
  law('l-447-1995', `${L}1995-10-26;447`, 'L. 447/1995', 'Legge quadro sull\'inquinamento acustico', ['ambiente']),

  // Polizia locale e sicurezza
  law('dlgs-285-1992', `${DLGS}1992-04-30;285`, 'D.Lgs. 285/1992', 'Nuovo codice della strada', ['polizia', 'mobilita']),
  law('dpr-495-1992', `${DPR}1992-12-16;495`, 'D.P.R. 495/1992', 'Regolamento di esecuzione del codice della strada', ['polizia', 'mobilita']),
  law('l-65-1986', `${L}1986-03-07;65`, 'L. 65/1986', 'Legge quadro sull\'ordinamento della polizia municipale', ['polizia'], COMUNI),
  law('rd-773-1931', `${RD}1931-06-18;773`, 'R.D. 773/1931', 'Testo unico delle leggi di pubblica sicurezza (TULPS)', ['polizia', 'commercio'], COMUNI),
  law('dl-14-2017', `${DL}2017-02-20;14`, 'D.L. 14/2017', 'Sicurezza delle città', ['polizia'], COMUNI_CM),

  // Servizi sociali
  law('l-328-2000', `${L}2000-11-08;328`, 'L. 328/2000', 'Sistema integrato di interventi e servizi sociali', ['sociale'], COMUNI),
  law('l-104-1992', `${L}1992-02-05;104`, 'L. 104/1992', 'Assistenza, integrazione sociale e diritti delle persone handicappate', ['sociale', 'personale']),
  law('dlgs-117-2017', `${DLGS}2017-07-03;117`, 'D.Lgs. 117/2017', 'Codice del Terzo settore', ['sociale']),
  law('dlgs-62-2024', `${DLGS}2024-05-03;62`, 'D.Lgs. 62/2024', 'Definizione della condizione di disabilità e valutazione di base', ['sociale'], COMUNI),

  // Istruzione
  law('dlgs-297-1994', `${DLGS}1994-04-16;297`, 'D.Lgs. 297/1994', 'Testo unico delle disposizioni legislative in materia di istruzione', ['istruzione']),
  law('l-23-1996', `${L}1996-01-11;23`, 'L. 23/1996', 'Norme per l\'edilizia scolastica', ['istruzione', 'patrimonio']),
  law('dlgs-63-2017', `${DLGS}2017-04-13;63`, 'D.Lgs. 63/2017', 'Effettività del diritto allo studio', ['istruzione']),
  law('dlgs-65-2017', `${DLGS}2017-04-13;65`, 'D.Lgs. 65/2017', 'Sistema integrato di educazione e istruzione da zero a sei anni', ['istruzione'], COMUNI),

  // Cultura e turismo
  law('dlgs-42-2004', `${DLGS}2004-01-22;42`, 'D.Lgs. 42/2004', 'Codice dei beni culturali e del paesaggio', ['cultura', 'urbanistica']),
  law('dlgs-79-2011', `${DLGS}2011-05-23;79`, 'D.Lgs. 79/2011', 'Codice della normativa statale in materia di turismo', ['cultura']),

  // Commercio e attività produttive
  law('dlgs-114-1998', `${DLGS}1998-03-31;114`, 'D.Lgs. 114/1998', 'Riforma della disciplina del commercio', ['commercio'], COMUNI),
  law('dpr-160-2010', `${DPR}2010-09-07;160`, 'D.P.R. 160/2010', 'Regolamento dello sportello unico per le attività produttive (SUAP)', ['commercio'], COMUNI),
  law('dlgs-59-2010', `${DLGS}2010-03-26;59`, 'D.Lgs. 59/2010', 'Attuazione della direttiva servizi nel mercato interno', ['commercio'], COMUNI),
  law('dlgs-222-2016', `${DLGS}2016-11-25;222`, 'D.Lgs. 222/2016', 'Individuazione dei procedimenti oggetto di SCIA e silenzio assenso', ['commercio', 'urbanistica'], COMUNI),
  law('l-287-1991', `${L}1991-08-25;287`, 'L. 287/1991', 'Aggiornamento della normativa sui pubblici esercizi', ['commercio'], COMUNI),

  // Protezione civile
  law('dlgs-1-2018', `${DLGS}2018-01-02;1`, 'D.Lgs. 1/2018', 'Codice della protezione civile', ['protezione_civile']),

  // Mobilità e trasporti
  law('dlgs-422-1997', `${DLGS}1997-11-19;422`, 'D.Lgs. 422/1997', 'Conferimento di funzioni in materia di trasporto pubblico locale', ['mobilita']),

  // Patrimonio
  law('dl-112-2008', `${DL}2008-06-25;112`, 'D.L. 112/2008', 'Sviluppo economico e finanza pubblica (piano delle alienazioni, art. 58)', ['patrimonio', 'contabilita']),
  law('dlgs-85-2010', `${DLGS}2010-05-28;85`, 'D.Lgs. 85/2010', 'Attribuzione di un patrimonio a comuni, province, città metropolitane', ['patrimonio']),
  law('l-392-1978', `${L}1978-07-27;392`, 'L. 392/1978', 'Disciplina delle locazioni di immobili urbani', ['patrimonio']),

  // Società partecipate e servizi pubblici locali
  law('dlgs-175-2016', `${DLGS}2016-08-19;175`, 'D.Lgs. 175/2016', 'Testo unico in materia di società a partecipazione pubblica', ['partecipate']),
  law('dlgs-201-2022', `${DLGS}2022-12-23;201`, 'D.Lgs. 201/2022', 'Riordino della disciplina dei servizi pubblici locali', ['partecipate']),

  // Elezioni e anagrafe
  law('l-1228-1954', `${L}1954-12-24;1228`, 'L. 1228/1954', 'Ordinamento delle anagrafi della popolazione residente', ['elezioni'], SOLO_COMUNE),
  law('dpr-223-1989', `${DPR}1989-05-30;223`, 'D.P.R. 223/1989', 'Regolamento anagrafico della popolazione residente', ['elezioni'], SOLO_COMUNE),
  law('dpr-396-2000', `${DPR}2000-11-03;396`, 'D.P.R. 396/2000', 'Regolamento dello stato civile', ['elezioni'], SOLO_COMUNE),
  law('dpr-223-1967', `${DPR}1967-03-20;223`, 'D.P.R. 223/1967', 'Testo unico sull\'elettorato attivo e sulle liste elettorali', ['elezioni'], SOLO_COMUNE),
  law('dpr-570-1960', `${DPR}1960-05-16;570`, 'D.P.R. 570/1960', 'Testo unico per l\'elezione degli organi delle amministrazioni comunali', ['elezioni'], SOLO_COMUNE),
  law('l-81-1993', `${L}1993-03-25;81`, 'L. 81/1993', 'Elezione diretta del sindaco e del consiglio comunale', ['elezioni'], SOLO_COMUNE),
  law('l-91-1992', `${L}1992-02-05;91`, 'L. 91/1992', 'Nuove norme sulla cittadinanza', ['elezioni'], SOLO_COMUNE),
];

const BY_URN = new Map(LAW_CATALOG.map((e) => [e.urn, e]));

/** Voci di base per un tipo di ente. */
export function catalogFor(tipo: EnteTipo): LawCatalogEntry[] {
  return LAW_CATALOG.filter((e) => e.enti.includes(tipo));
}

/** Voce con quell'URN (maiuscole ignorate). */
export function catalogByUrn(urn: string): LawCatalogEntry | undefined {
  return BY_URN.get(urn.trim().toLowerCase());
}
