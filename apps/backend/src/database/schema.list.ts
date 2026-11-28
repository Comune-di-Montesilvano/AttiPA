import { ApiToken } from '../entities/api-token.entity.js';
import { Document } from '../entities/document.entity.js';
import { DocumentChunk } from '../entities/document-chunk.entity.js';
import { DocumentVersion } from '../entities/document-version.entity.js';
import { AppSetting } from '../entities/app-setting.entity.js';
import { User } from '../entities/user.entity.js';
import { InitialSchema1795765905390 } from './migrations/1795765905390-InitialSchema.js';
import { ApiTokens1795862400000 } from './migrations/1795862400000-ApiTokens.js';
import { Norme1795948800000 } from './migrations/1795948800000-Norme.js';

// Elenco esplicito (niente glob): stesso set per runtime, CLI e test.
// database.module.migrations.spec.ts controlla che nessun file resti fuori.
export const ENTITIES = [AppSetting, User, ApiToken, Document, DocumentVersion, DocumentChunk];

/** In ordine di timestamp: migrations.integration.spec.ts annulla l'ultima. */
export const MIGRATIONS = [InitialSchema1795765905390, ApiTokens1795862400000, Norme1795948800000];
