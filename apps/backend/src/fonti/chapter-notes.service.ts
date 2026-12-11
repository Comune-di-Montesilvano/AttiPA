import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DataSource, IsNull, type EntityManager } from 'typeorm';
import type { NotaCapitolo } from '@attipa/shared-types';
import { ChapterNote } from '../entities/chapter-note.entity.js';
import type { ChapterNoteDto } from './dto/fonti.dto.js';
import { checkRange } from './fonti.service.js';

/** Capitolo citato in un risultato Tinn: articolo null = non noto (valgono le note di tutti gli articoli). */
export interface ChapterRef {
  tipo: 'S' | 'E';
  capitolo: number;
  articolo: number | null;
}

export const noteInfo = (n: ChapterNote): NotaCapitolo => ({
  id: n.id,
  tipo: n.tipo,
  capitolo: n.capitolo,
  articolo: n.articolo,
  testo: n.testo,
  validFrom: n.validFrom,
  validTo: n.validTo,
  createdBy: n.createdBy,
  updatedBy: n.updatedBy,
});

/** Giorno precedente di una data AAAA-MM-GG. */
export function dayBefore(date: string): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** Note dell'ente sui capitoli Tinn, storicizzate: una nota nuova chiude quella aperta sullo stesso capitolo/articolo. */
@Injectable()
export class ChapterNotesService {
  constructor(private readonly ds: DataSource) {}

  async list(): Promise<NotaCapitolo[]> {
    const rows = await this.ds
      .getRepository(ChapterNote)
      .find({ order: { tipo: 'ASC', capitolo: 'ASC', articolo: 'ASC', validFrom: 'ASC' } });
    return rows.map(noteInfo);
  }

  async create(dto: ChapterNoteDto, user: string): Promise<NotaCapitolo> {
    checkRange(dto.validFrom, dto.validTo);
    return this.ds.transaction(async (em) => {
      await this.closeOpen(em, dto);
      const n = Object.assign(new ChapterNote(), {
        id: randomUUID(),
        tipo: dto.tipo,
        capitolo: dto.capitolo,
        articolo: dto.articolo ?? null,
        testo: dto.testo,
        validFrom: dto.validFrom,
        validTo: dto.validTo ?? null,
        createdBy: user,
        updatedBy: null,
      });
      await em.getRepository(ChapterNote).insert(n);
      return noteInfo(n);
    });
  }

  /** Nota aperta sullo stesso capitolo/articolo: chiusa il giorno prima; se inizia dopo la nuova, conflitto. */
  private async closeOpen(em: EntityManager, dto: ChapterNoteDto): Promise<void> {
    const repo = em.getRepository(ChapterNote);
    const open = await repo.find({
      where: { tipo: dto.tipo, capitolo: dto.capitolo, articolo: dto.articolo ?? IsNull(), validTo: IsNull() },
      lock: { mode: 'pessimistic_write' },
    });
    for (const o of open) {
      if (o.validFrom >= dto.validFrom) {
        throw new ConflictException(`Nota già presente dal ${o.validFrom} sullo stesso capitolo: modificala invece di aggiungerne una`);
      }
      await repo.update({ id: o.id }, { validTo: dayBefore(dto.validFrom) });
    }
  }

  async update(id: string, dto: ChapterNoteDto, user: string): Promise<NotaCapitolo> {
    checkRange(dto.validFrom, dto.validTo);
    const repo = this.ds.getRepository(ChapterNote);
    const n = await repo.findOneBy({ id });
    if (!n) throw new NotFoundException('Nota non trovata');
    Object.assign(n, {
      tipo: dto.tipo,
      capitolo: dto.capitolo,
      articolo: dto.articolo ?? null,
      testo: dto.testo,
      validFrom: dto.validFrom,
      validTo: dto.validTo ?? null,
      updatedBy: user,
    });
    await repo.save(n);
    return noteInfo(n);
  }

  async remove(id: string): Promise<void> {
    const r = await this.ds.getRepository(ChapterNote).delete({ id });
    if (!r.affected) throw new NotFoundException('Nota non trovata');
  }

  /** Note valide alla data sui capitoli citati (stesso tipo e capitolo; articolo uguale, o nota per tutti gli articoli). */
  async forRefs(refs: ChapterRef[], date: string): Promise<NotaCapitolo[]> {
    if (!refs.length) return [];
    const caps = [...new Set(refs.map((r) => r.capitolo))];
    const rows = await this.ds
      .getRepository(ChapterNote)
      .createQueryBuilder('n')
      .where('n.capitolo IN (:...caps)', { caps })
      .andWhere('n.valid_from <= :date', { date })
      .andWhere('(n.valid_to IS NULL OR n.valid_to >= :date)', { date })
      .orderBy('n.tipo')
      .addOrderBy('n.capitolo')
      .addOrderBy('n.articolo', 'ASC', 'NULLS FIRST')
      .getMany();
    return rows
      .filter((n) =>
        refs.some(
          (r) => r.tipo === n.tipo && r.capitolo === n.capitolo && (n.articolo === null || r.articolo === null || r.articolo === n.articolo),
        ),
      )
      .map(noteInfo);
  }
}
