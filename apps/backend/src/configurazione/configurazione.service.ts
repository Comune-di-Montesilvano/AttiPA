import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { gunzipSync, gzipSync } from 'node:zlib';
import { DataSource, In, Not, type EntityTarget, type ObjectLiteral } from 'typeorm';
import type { ConfigurazioneRiepilogo } from '@attipa/shared-types';
import { AppSetting } from '../entities/app-setting.entity.js';
import { Appointment } from '../entities/appointment.entity.js';
import { ChapterNote } from '../entities/chapter-note.entity.js';
import { Document } from '../entities/document.entity.js';
import { DocumentVersion } from '../entities/document-version.entity.js';
import { EntityFact } from '../entities/entity-fact.entity.js';
import { OrgUnit } from '../entities/org-unit.entity.js';
import { Source } from '../entities/source.entity.js';
import { SourceVersion } from '../entities/source-version.entity.js';
import { LawQueueService } from '../norme/law-queue.service.js';
import { NormeService } from '../norme/norme.service.js';

const FORMATO = 'attipa-configurazione';
const VERSIONE = 1;
/** Impostazioni proprie dell'ente; le altre sono tecniche o stato di esecuzione. */
const SETTINGS = ['ente', 'assistente.contesto'];
/** Limite del JSON decompresso: protegge da file gzip anomali. */
const MAX_JSON = 512 * 1024 * 1024;

/** Tabelle nell'ordine di inserimento (prima i riferiti). */
const TABLES: [string, EntityTarget<ObjectLiteral>][] = [
  ['settings', AppSetting],
  ['entityFacts', EntityFact],
  ['orgUnits', OrgUnit],
  ['appointments', Appointment],
  ['chapterNotes', ChapterNote],
  ['documents', Document],
  ['documentVersions', DocumentVersion],
  ['sources', Source],
  ['sourceVersions', SourceVersion],
];

type Row = Record<string, unknown>;
type Dati = Record<string, Row[]> & { leggi: { urn: string; title: string }[] };
interface FileConfig {
  formato: string;
  versione: number;
  esportato: string;
  migrazione: string;
  dati: Dati;
}

/** Export e import della configurazione dell'ente (fonti, incarichi, strutture, note, testi dell'ente). */
@Injectable()
export class ConfigurazioneService {
  private readonly log = new Logger(ConfigurazioneService.name);

  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly norme: NormeService,
    private readonly lawQueue: LawQueueService,
  ) {}

  async export(): Promise<Buffer> {
    const dati = { leggi: [] } as unknown as Dati;
    for (const [key, entity] of TABLES) {
      const repo = this.ds.getRepository(entity);
      const where =
        key === 'settings' ? { key: In(SETTINGS) } : key === 'documents' ? { source: Not('normattiva') } : key === 'documentVersions' ? { document: { source: Not('normattiva') } } : {};
      const order = key === 'settings' ? { key: 'ASC' as const } : { id: 'ASC' as const };
      // Anche le colonne escluse dalle select di default (es. il PDF originale).
      const select = Object.fromEntries(repo.metadata.columns.map((c) => [c.propertyName, true]));
      const rows = (await repo.find({ select, where, order })) as Row[];
      dati[key] = rows.map((r) => (key === 'documentVersions' ? { ...r, original: r['original'] ? (r['original'] as Buffer).toString('base64') : null } : { ...r }));
    }
    dati.leggi = (
      (await this.ds.query(
        `SELECT normattiva_urn AS urn, title FROM documents WHERE source = 'normattiva' AND normattiva_urn IS NOT NULL
         AND origine IS DISTINCT FROM 'catalogo' ORDER BY normattiva_urn`,
      )) as { urn: string; title: string }[]
    ).map((l) => ({ urn: l.urn, title: l.title }));
    const file: FileConfig = { formato: FORMATO, versione: VERSIONE, esportato: new Date().toISOString(), migrazione: await this.lastMigration(), dati };
    this.log.log(`configurazione esportata: ${TABLES.map(([k]) => `${k} ${dati[k]!.length}`).join(', ')}, leggi ${dati.leggi.length}`);
    return gzipSync(JSON.stringify(file));
  }

  /** Anteprima (nessuna scrittura) o import in un'unica transazione; solo su un'istanza senza configurazione. */
  async import(data: Buffer, apply: boolean, user: string): Promise<ConfigurazioneRiepilogo> {
    const file = await this.parse(data);
    await this.ensureEmpty();
    const conteggi = Object.fromEntries(TABLES.map(([k]) => [k, file.dati[k]!.length]));
    const avvisi: string[] = [];
    if (!file.dati['settings']!.some((s) => s['key'] === 'ente')) avvisi.push('Il file non contiene i dati dell\'ente.');
    if (file.dati.leggi.length) avvisi.push(`${file.dati.leggi.length} leggi aggiunte a mano verranno riscaricate da Normattiva.`);
    const riepilogo = { esportato: file.esportato, migrazione: file.migrazione, conteggi, leggi: file.dati.leggi.length, avvisi, applicato: false };
    if (!apply) return riepilogo;

    const published: string[] = [];
    await this.ds.transaction(async (em) => {
      await em.query(`LOCK TABLE sources, appointments, org_units IN EXCLUSIVE MODE`);
      await this.ensureEmpty(em.query.bind(em));
      for (const [key, entity] of TABLES) {
        let rows = file.dati[key]!;
        if (key === 'settings') {
          await em.getRepository(AppSetting).delete({ key: In(rows.map((r) => r['key'] as string)) });
        }
        if (key === 'documentVersions') rows = rows.map((r) => ({ ...r, original: r['original'] ? Buffer.from(r['original'] as string, 'base64') : null }));
        // Riferimenti tra versioni delle fonti: inseriti dopo, quando tutte le righe esistono.
        if (key === 'sourceVersions') rows = rows.map((r) => ({ ...r, replacesId: null, closedById: null }));
        for (let i = 0; i < rows.length; i += 200) await em.createQueryBuilder().insert().into(entity).values(rows.slice(i, i + 200)).execute();
        if (key === 'documentVersions') {
          for (const v of rows.filter((r) => r['status'] === 'published')) {
            await this.norme.importChunks(em, v['id'] as string, v['markdown'] as string);
            published.push(v['id'] as string);
          }
        }
      }
      for (const r of file.dati['sourceVersions']!) {
        // SQL diretto: un update via repository cambierebbe updated_at.
        if (r['replacesId'] || r['closedById']) {
          await em.query(`UPDATE source_versions SET replaces_id = $2, closed_by_id = $3 WHERE id = $1`, [r['id'], r['replacesId'] ?? null, r['closedById'] ?? null]);
        }
      }
    });
    this.norme.queueEmbeddings(published);
    for (const l of file.dati.leggi) {
      await this.lawQueue.enqueue({ azione: 'scarica', chiave: l.urn, richiesta: { ref: l.urn }, origine: 'admin', richiestoDa: user });
    }
    this.log.log(`configurazione importata da ${user}: ${Object.entries(conteggi).map(([k, n]) => `${k} ${n}`).join(', ')}, leggi ${file.dati.leggi.length}`);
    return { ...riepilogo, applicato: true };
  }

  private async parse(data: Buffer): Promise<FileConfig> {
    let file: FileConfig;
    try {
      file = JSON.parse(gunzipSync(data, { maxOutputLength: MAX_JSON }).toString('utf8')) as FileConfig;
    } catch {
      throw new BadRequestException('File non valido: serve il file .json.gz esportato da AttiPA');
    }
    if (file?.formato !== FORMATO || typeof file.dati !== 'object' || file.dati === null) {
      throw new BadRequestException('File non valido: non è una configurazione esportata da AttiPA');
    }
    if (file.versione !== VERSIONE) throw new BadRequestException(`Versione del file ${String(file.versione)} non supportata (attesa ${VERSIONE})`);
    for (const [k] of TABLES) if (!Array.isArray(file.dati[k])) throw new BadRequestException(`File incompleto: manca «${k}»`);
    if (!Array.isArray(file.dati.leggi)) throw new BadRequestException('File incompleto: manca «leggi»');
    const [known] = (await this.ds.query(`SELECT 1 FROM migrations WHERE name = $1`, [String(file.migrazione)])) as unknown[];
    if (!known) throw new BadRequestException('Il file viene da una versione di AttiPA più recente: aggiornare prima questa istanza');
    return file;
  }

  /** Istanza senza configurazione: niente fonti, incarichi, strutture, note, dati dell'ente, testi propri. */
  private async ensureEmpty(query: (sql: string) => Promise<unknown> = (sql) => this.ds.query(sql)): Promise<void> {
    const [c] = (await query(
      `SELECT (SELECT count(*) FROM sources)::int AS fonti, (SELECT count(*) FROM appointments)::int AS incarichi,
              (SELECT count(*) FROM org_units)::int AS strutture, (SELECT count(*) FROM chapter_notes)::int AS note,
              (SELECT count(*) FROM entity_facts)::int AS dati, (SELECT count(*) FROM documents WHERE source <> 'normattiva')::int AS testi`,
    )) as Record<string, number>[];
    const present = Object.entries(c!).filter(([, n]) => n > 0);
    if (present.length) {
      throw new ConflictException(`Istanza già configurata (${present.map(([k, n]) => `${k} ${n}`).join(', ')}): l'import si fa solo su un'istanza vuota`);
    }
  }

  private async lastMigration(): Promise<string> {
    const [m] = (await this.ds.query(`SELECT name FROM migrations ORDER BY timestamp DESC, id DESC LIMIT 1`)) as { name: string }[];
    return m?.name ?? '';
  }
}
