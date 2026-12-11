import { ApiToken } from '../entities/api-token.entity.js';
import { Document } from '../entities/document.entity.js';
import { DocumentChunk } from '../entities/document-chunk.entity.js';
import { DocumentVersion } from '../entities/document-version.entity.js';
import { AppSetting } from '../entities/app-setting.entity.js';
import { Appointment } from '../entities/appointment.entity.js';
import { EntityFact } from '../entities/entity-fact.entity.js';
import { LawImport } from '../entities/law-import.entity.js';
import { Conversation } from '../entities/conversation.entity.js';
import { ConversationDocument } from '../entities/conversation-document.entity.js';
import { ConversationMessageRow } from '../entities/conversation-message.entity.js';
import { ChapterNote } from '../entities/chapter-note.entity.js';
import { AssistantRunRow } from '../entities/assistant-run.entity.js';
import { ConversationQueueRow } from '../entities/conversation-queue.entity.js';
import { OrgUnit } from '../entities/org-unit.entity.js';
import { Source } from '../entities/source.entity.js';
import { SourceVersion } from '../entities/source-version.entity.js';
import { User } from '../entities/user.entity.js';
import { InitialSchema1795765905390 } from './migrations/1795765905390-InitialSchema.js';
import { ApiTokens1795862400000 } from './migrations/1795862400000-ApiTokens.js';
import { Norme1795948800000 } from './migrations/1795948800000-Norme.js';
import { Fonti1796035200000 } from './migrations/1796035200000-Fonti.js';
import { FontiMinori1796121600000 } from './migrations/1796121600000-FontiMinori.js';
import { ChunkScope1796208000000 } from './migrations/1796208000000-ChunkScope.js';
import { TokenContext1796208000001 } from './migrations/1796208000001-TokenContext.js';
import { LawImports1796294400000 } from './migrations/1796294400000-LawImports.js';
import { Conversazioni1796380800000 } from './migrations/1796380800000-Conversazioni.js';
import { ConversationType1796467200000 } from './migrations/1796467200000-ConversationType.js';
import { LawJobLease1796553600000 } from './migrations/1796553600000-LawJobLease.js';
import { MessageUsage1796640000000 } from './migrations/1796640000000-MessageUsage.js';
import { RunsAndQueue1796700000000 } from './migrations/1796700000000-RunsAndQueue.js';
import { MessageDraft1796786400000 } from './migrations/1796786400000-MessageDraft.js';
import { ChapterNotes1796872800000 } from './migrations/1796872800000-ChapterNotes.js';

// Elenco esplicito (niente glob): stesso set per runtime, CLI e test.
// database.module.migrations.spec.ts controlla che nessun file resti fuori.
export const ENTITIES = [
  AppSetting,
  User,
  ApiToken,
  Document,
  DocumentVersion,
  DocumentChunk,
  EntityFact,
  OrgUnit,
  Source,
  SourceVersion,
  Appointment,
  LawImport,
  Conversation,
  ConversationMessageRow,
  AssistantRunRow,
  ConversationQueueRow,
  ConversationDocument,
  ChapterNote,
];

/** In ordine di timestamp: migrations.integration.spec.ts annulla l'ultima. */
export const MIGRATIONS = [InitialSchema1795765905390, ApiTokens1795862400000, Norme1795948800000, Fonti1796035200000, FontiMinori1796121600000, ChunkScope1796208000000, TokenContext1796208000001, LawImports1796294400000, Conversazioni1796380800000, ConversationType1796467200000, LawJobLease1796553600000, MessageUsage1796640000000, RunsAndQueue1796700000000, MessageDraft1796786400000, ChapterNotes1796872800000];
