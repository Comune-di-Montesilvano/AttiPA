import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { normalizeContextProfile, type ContextProfile } from '@attipa/shared-types';
import { AppSetting } from '../entities/app-setting.entity.js';

/** app_settings: profilo di contesto dell'assistente interno e predefinito dei token MCP. */
export const CONTEXT_KEY = 'assistente.contesto';

/**
 * Quanto testo delle norme arriva al modello dell'assistente: lo sceglie l'admin in base al modello
 * configurato. Vale anche per i token MCP senza un profilo proprio.
 */
@Injectable()
export class ContextSettingsService {
  constructor(@InjectDataSource() private readonly ds: DataSource) {}

  async profile(): Promise<ContextProfile> {
    const row = await this.ds.getRepository(AppSetting).findOneBy({ key: CONTEXT_KEY });
    return normalizeContextProfile(row?.value);
  }

  /** Salva il profilo riportato nei limiti; restituisce quello salvato. */
  async save(value: unknown, user: string): Promise<ContextProfile> {
    const profile = normalizeContextProfile(value);
    await this.ds.getRepository(AppSetting).save({ key: CONTEXT_KEY, value: profile, updatedBy: user });
    return profile;
  }

  /** Profilo di un token MCP: il suo, se l'ha, altrimenti quello dell'assistente. */
  async forToken(own: unknown): Promise<ContextProfile> {
    return own ? normalizeContextProfile(own) : this.profile();
  }
}
