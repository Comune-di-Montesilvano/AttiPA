import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ActionIcon, Alert, Button, Grid, Group, Loader, Paper, Stack, Text, Textarea, Title, UnstyledButton } from '@mantine/core';
import type { ConversationDetail, ConversationMessage, ConversationSummary, LlmStatus } from '@attipa/shared-types';
import {
  ApiError,
  addDocument,
  approveDocument,
  createConversation,
  deleteConversation,
  downloadDocument,
  downloadMessageRtf,
  errorText,
  getConversation,
  getLlmStatus,
  listConversations,
  removeDocument,
  replaceDocument,
  sendMessage,
  undoDocument,
  updateConversation,
} from './api';
import { describeLlmStatus, describeStep } from './assistant-format';
import { DocumentiBar, type DocumentActions } from './components/DocumentiBar';
import { Intervista, type InterviewResult } from './components/Intervista';
import { changeLine, sortConversations, tipoLabel } from './conversation-format';
import { ErrorAlert } from './components';
import { Markdown } from './Markdown';

const BUSY_409 = "L'assistente sta già rispondendo in questa conversazione: attendi la risposta.";

const bubble = (ruolo: ConversationMessage['ruolo']) =>
  ({ background: ruolo === 'user' ? '#eef3fb' : '#f6f6f6', borderRadius: 8, padding: '0.5rem 0.75rem', margin: '0.5rem 0' }) as const;

function Message({ m, canDownload, onDownload }: { m: ConversationMessage; canDownload: boolean; onDownload: () => void }) {
  return (
    <div style={bubble(m.ruolo)}>
      <strong>{m.ruolo === 'user' ? 'Tu' : 'Assistente'}</strong>
      {m.ruolo === 'user' ? <div style={{ whiteSpace: 'pre-wrap' }}>{m.contenuto}</div> : <Markdown text={m.contenuto} />}
      {m.steps.length > 0 && (
        <details style={{ marginTop: '0.25rem', fontSize: '0.85rem', color: '#555' }}>
          <summary>Dati consultati ({m.steps.length})</summary>
          <ul>
            {m.steps.map((s, j) => (
              <li key={j}>{describeStep(s)}</li>
            ))}
          </ul>
        </details>
      )}
      {m.modifiche.length > 0 && (
        <details style={{ marginTop: '0.25rem', fontSize: '0.85rem' }}>
          <summary>Modifiche al documento ({m.modifiche.length})</summary>
          {m.modifiche.map((c, j) => (
            <div key={j} style={{ margin: '0.25rem 0' }}>
              <strong>{changeLine(c)}</strong>
              {c.prima && <div style={{ color: '#a33', whiteSpace: 'pre-wrap' }}>− {c.prima}</div>}
              {c.dopo && <div style={{ color: '#285', whiteSpace: 'pre-wrap' }}>+ {c.dopo}</div>}
            </div>
          ))}
        </details>
      )}
      {canDownload && m.ruolo === 'assistant' && (
        <Button size="compact-xs" variant="subtle" mt={4} onClick={onDownload}>
          Scarica RTF
        </Button>
      )}
    </div>
  );
}

export function Assistant() {
  const [status, setStatus] = useState<LlmStatus | null>(null);
  const [list, setList] = useState<ConversationSummary[] | null>(null);
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [interview, setInterview] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  const reloadList = useCallback(
    () =>
      listConversations()
        .then((l) => {
          setList(sortConversations(l));
          return l;
        })
        .catch((e: unknown) => {
          setError(errorText(e));
          return [] as ConversationSummary[];
        }),
    [],
  );

  useEffect(() => {
    getLlmStatus()
      .then(setStatus)
      .catch(() => setStatus(null));
    void reloadList().then((l) => l.length === 0 && setInterview(true));
  }, [reloadList]);

  useEffect(() => {
    end.current?.scrollIntoView?.({ behavior: 'smooth' });
  }, [detail?.messaggi.length, busy]);

  const open = async (id: string) => {
    setError(null);
    setNotes([]);
    setInterview(false);
    try {
      setDetail(await getConversation(id));
    } catch (e) {
      setError(errorText(e));
    }
  };

  /** Azione sui documenti: errori mostrati, conversazione ricaricata. */
  const run = async (fn: () => Promise<unknown>) => {
    if (!detail) return;
    setBusy(true);
    setError(null);
    try {
      await fn();
      setDetail(await getConversation(detail.id));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const start = async (r: InterviewResult) => {
    setBusy(true);
    setError(null);
    const problems: string[] = [];
    try {
      const c = await createConversation({
        azione: r.azione,
        documenti: r.documenti.map((d) => (d.tipo === 'altro' ? { tipo: d.tipo, tipoLibero: d.tipoLibero } : { tipo: d.tipo })),
      });
      // Un caricamento non riuscito resta segnalato sul documento: la conversazione c'è comunque.
      for (const [i, d] of r.documenti.entries()) {
        try {
          await addDocument(c.id, { tipo: d.tipo, ...(d.tipo === 'altro' ? { tipoLibero: d.tipoLibero } : {}), azione: r.azione, file: d.file });
        } catch (e) {
          problems.push(`Documento ${i + 1} (${tipoLabel(d.tipo, d.tipoLibero)}): ${errorText(e)}`);
        }
      }
      setNotes(problems);
      setInterview(false);
      setDetail(await getConversation(c.id));
      await reloadList();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    const text = input.trim();
    if (!text || busy || !detail) return;
    const pending: ConversationMessage = { id: 'pending', ruolo: 'user', contenuto: text, steps: [], modifiche: [], creato: new Date().toISOString() };
    setDetail({ ...detail, messaggi: [...detail.messaggi, pending] });
    setInput('');
    setBusy(true);
    setError(null);
    try {
      await sendMessage(detail.id, text);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 409 ? BUSY_409 : errorText(err));
      setInput(text);
    } finally {
      try {
        setDetail(await getConversation(detail.id));
        await reloadList();
      } catch {
        // resta la vista corrente
      }
      setBusy(false);
    }
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  };

  const togglePin = async (c: ConversationSummary) => {
    try {
      await updateConversation(c.id, { fissata: !c.fissata });
      await reloadList();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const remove = async (id: string) => {
    setConfirmDelete(null);
    try {
      await deleteConversation(id);
      if (detail?.id === id) setDetail(null);
      await reloadList();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const actions: DocumentActions | null = detail
    ? {
        download: (n) => run(() => downloadDocument(detail.id, n)),
        replace: (n, f) => run(() => replaceDocument(detail.id, n, f)),
        undo: (n) => run(() => undoDocument(detail.id, n)),
        remove: (n) => run(() => removeDocument(detail.id, n)),
        approve: (n) => run(() => approveDocument(detail.id, n)),
        add: (d) => run(() => addDocument(detail.id, d)),
      }
    : null;
  // Senza documenti modificabili (parere, domanda) la risposta stessa si scarica in RTF.
  const replyDownload = !!detail && !detail.documenti.some((d) => d.azione !== 'parere');

  return (
    <Grid>
      <Grid.Col span={{ base: 12, md: 3 }}>
        <Stack gap="xs">
          <Title order={4}>Le mie conversazioni</Title>
          <Button
            size="xs"
            onClick={() => {
              setDetail(null);
              setNotes([]);
              setInterview(true);
            }}
          >
            Nuova
          </Button>
          {list === null && <Loader size="sm" />}
          {list?.length === 0 && (
            <Text size="sm" c="dimmed">
              Nessuna conversazione.
            </Text>
          )}
          {list?.map((c) => (
            <Group key={c.id} gap={4} wrap="nowrap" justify="space-between">
              <UnstyledButton onClick={() => void open(c.id)} style={{ fontWeight: detail?.id === c.id ? 700 : 400, flex: 1, minWidth: 0 }}>
                <Text size="sm" truncate>
                  {c.titolo}
                </Text>
                <Text size="xs" c="dimmed">
                  {new Date(c.ultimaAttivita).toLocaleDateString('it-IT')}
                </Text>
              </UnstyledButton>
              <ActionIcon
                variant={c.fissata ? 'filled' : 'subtle'}
                size="sm"
                aria-label={c.fissata ? 'Sblocca' : 'Fissa'}
                title={c.fissata ? 'Sblocca' : 'Fissa: non viene cancellata dalla conservazione'}
                onClick={() => void togglePin(c)}
              >
                📌
              </ActionIcon>
              {confirmDelete === c.id ? (
                <Button size="compact-xs" color="red" onClick={() => void remove(c.id)}>
                  Elimina
                </Button>
              ) : (
                <ActionIcon variant="subtle" color="red" size="sm" aria-label="Elimina conversazione" onClick={() => setConfirmDelete(c.id)}>
                  🗑
                </ActionIcon>
              )}
            </Group>
          ))}
        </Stack>
      </Grid.Col>

      <Grid.Col span={{ base: 12, md: 9 }}>
        <section>
          <Title order={2}>Assistente</Title>
          {status && <p style={{ color: status.error ? '#a33' : '#666', fontSize: '0.9rem' }}>{describeLlmStatus(status)}</p>}
          <ErrorAlert error={error} />
          {notes.length > 0 && (
            <Alert color="yellow" title="Documenti non caricati" mb="sm">
              {notes.map((n) => (
                <div key={n}>{n}</div>
              ))}
            </Alert>
          )}
          {interview && <Intervista busy={busy} onStart={(r) => void start(r)} />}
          {!interview && !detail && <Text c="dimmed">Scegli una conversazione o iniziane una nuova.</Text>}
          {detail && actions && (
            <Stack>
              <Title order={3}>{detail.titolo}</Title>
              {(detail.documenti.length > 0 || detail.intervista.documenti.length > 0) && (
                <DocumentiBar documenti={detail.documenti} azione={detail.intervista.azione} busy={busy} actions={actions} />
              )}
              <Paper p={0}>
                {detail.messaggi.map((m) => (
                  <Message key={m.id} m={m} canDownload={replyDownload} onDownload={() => void run(() => downloadMessageRtf(detail.id, m.id))} />
                ))}
              </Paper>
              {busy && <p aria-live="polite">L&apos;assistente sta lavorando… (con un modello locale può servire qualche minuto)</p>}
              <div ref={end} />
              <form onSubmit={(e) => void send(e)} style={{ display: 'grid', gap: '0.5rem' }}>
                <Textarea
                  aria-label="Messaggio all'assistente"
                  autosize
                  minRows={3}
                  maxLength={8000}
                  value={input}
                  onChange={(e) => setInput(e.currentTarget.value)}
                  onKeyDown={onKey}
                  placeholder="Scrivi all'assistente (Invio per inviare, Maiusc+Invio per andare a capo)"
                  disabled={busy}
                />
                <Group>
                  <Button type="submit" disabled={busy || !input.trim()}>
                    Invia
                  </Button>
                </Group>
              </form>
            </Stack>
          )}
        </section>
      </Grid.Col>
    </Grid>
  );
}
