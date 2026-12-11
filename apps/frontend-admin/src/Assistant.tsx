import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { ActionIcon, Alert, Button, Grid, Group, Loader, Paper, Stack, Text, Textarea, Title, UnstyledButton } from '@mantine/core';
import type { AssistantStreamEvent, ConversationDetail, ConversationMessage, ConversationSummary, LlmStatus, QueuedMessage, RunSummary, TipoConversazione } from '@attipa/shared-types';
import {
  ApiError,
  addDocument,
  approveDocument,
  convertToAct,
  createChat,
  createConversation,
  deleteConversation,
  dequeueMessage,
  downloadDocument,
  downloadMessageRtf,
  enqueueMessage,
  errorText,
  followConversation,
  formatDateTime,
  getConversation,
  getLlmStatus,
  getRun,
  listConversations,
  removeDocument,
  saveDraft,
  stepText,
  replaceDocument,
  interruptConversation,
  sendQueueNow,
  undoDocument,
  updateConversation,
} from './api';
import { describeLlmStatus, describeStep } from './assistant-format';
import { DocumentiBar, type DocumentActions } from './components/DocumentiBar';
import { Intervista, type InterviewResult } from './components/Intervista';
import { applyEvent, fromRun, looksLooping, openCallLabel, pendingQuestion, promptSummary, timeline, type LiveRun } from './live-run';
import { FILE_ACCEPT, MAX_FILE_BYTES, callLine, num, changeLine, chatAttachment, convertChat, sortConversations, tipoLabel, usoSummary } from './conversation-format';
import { ErrorAlert } from './components';
import { Markdown } from './Markdown';
import { createDraftSaver, draftOnOpen } from './draft';


const bubble = (ruolo: ConversationMessage['ruolo']) =>
  ({ background: ruolo === 'user' ? '#eef3fb' : '#f6f6f6', borderRadius: 8, padding: '0.5rem 0.75rem', margin: '0.5rem 0' }) as const;

/** Dettaglio di un giro (chiamate e ragionamento completi), caricato dal server quando si apre. */
function RunLazy({ convId, giroId, summary }: { convId: string; giroId: string; summary: string }) {
  const [run, setRun] = useState<LiveRun | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <details
      style={{ marginTop: '0.25rem', fontSize: '0.8rem', color: '#666' }}
      onToggle={(e) => {
        if (!e.currentTarget.open || run) return;
        getRun(convId, giroId)
          .then((g) => setRun(fromRun(g, Date.now())))
          .catch((x: unknown) => setErr(errorText(x)));
      }}
    >
      <summary>{summary}</summary>
      {err ? <Text c="red" size="xs">{err}</Text> : run ? <RunDetail run={run} now={0} running={false} /> : <Loader size="xs" />}
    </details>
  );
}

/** Giro finito in errore: resta nella conversazione con il motivo e il suo dettaglio. */
function FailedRun({ convId, g }: { convId: string; g: RunSummary }) {
  return (
    <div style={{ ...bubble('assistant'), background: '#fff4e6' }}>
      <strong>Risposta non riuscita</strong> ({formatDateTime(g.inizio)}){g.errore ? `: ${g.errore}` : ''}
      <div style={{ whiteSpace: 'pre-wrap', fontSize: '0.85rem', color: '#555' }}>Domanda: {g.domanda}</div>
      <RunLazy convId={convId} giroId={g.id} summary="Dettaglio del giro" />
    </div>
  );
}

function Message({ m, convId, canDownload, onDownload }: { m: ConversationMessage; convId: string; canDownload: boolean; onDownload: () => void }) {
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
      {m.giroId ? (
        <RunLazy convId={convId} giroId={m.giroId} summary={m.uso.length ? `Modello: ${usoSummary(m.uso)}` : 'Dettaglio del giro'} />
      ) : m.uso.length > 0 && (
        <details style={{ marginTop: '0.25rem', fontSize: '0.8rem', color: '#666' }}>
          <summary>Modello: {usoSummary(m.uso)}</summary>
          <ol>
            {m.uso.map((c, j) => (
              <li key={j}>{callLine(c)}</li>
            ))}
          </ol>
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

/** Chiamate al modello con il loro ragionamento; quella in corso con fase, tempo e token stimati. */
function RunDetail({ run, now, running }: { run: LiveRun; now: number; running: boolean }) {
  const calls = running ? run.chiamate : run.chiamate.filter((c) => c.info || c.ragionamento);
  const current = run.chiamate[run.chiamate.length - 1]!;
  // Solo la coda: basta a vedere un giro a vuoto e resta veloce a ogni frammento.
  const looping = running && looksLooping(current.ragionamento.slice(-20_000));
  return (
    <ol style={{ margin: 0, paddingLeft: '1.25rem', fontSize: '0.8rem', color: '#555' }}>
      {calls.map((c, i) => {
        const inCorso = running && i === calls.length - 1;
        return (
          <li key={i}>
            <details open={inCorso}>
              <summary>
                {c.revisione && 'Revisione della bozza · '}
                {c.info ? `Modello: ${callLine(c.info)}` : openCallLabel(run, now, running)}
                {c.ragionamento && ` · ragionamento ${num(c.ragionamento.length)} caratteri`}
              </summary>
              {inCorso && looping && (
                <Alert color="orange" p="xs" my={4}>
                  Il modello sembra girare a vuoto: ripete le stesse frasi. Valuta Interrompi.
                </Alert>
              )}
              {c.prompt && (
                // Debug (dev, LLM_SAVE_PROMPTS): richiesta completa mandata al modello in questa chiamata.
                <details style={{ margin: '0.25rem 0' }}>
                  <summary>{promptSummary(c.prompt)}</summary>
                  <div style={{ fontSize: '0.75rem' }}>Strumenti offerti: {c.prompt.strumenti.join(', ') || 'nessuno'}</div>
                  {c.prompt.messaggi.map((m, j) => (
                    <div key={j} style={{ borderLeft: '2px solid #ddd', paddingLeft: '0.5rem', margin: '0.25rem 0' }}>
                      <strong>{m.ruolo}</strong>
                      {m.chiamate?.map((t, k) => (
                        <div key={k}>→ {stepText({ strumento: t.nome, parametri: t.parametri })}</div>
                      ))}
                      {m.testo && <div style={{ whiteSpace: 'pre-wrap', maxHeight: '16rem', overflowY: 'auto', background: '#fafafa' }}>{m.testo}</div>}
                    </div>
                  ))}
                </details>
              )}
              {c.ragionamento && <div style={{ whiteSpace: 'pre-wrap', maxHeight: '16rem', overflowY: 'auto', background: '#fafafa', padding: '0.25rem' }}>{c.ragionamento}</div>}
            </details>
          </li>
        );
      })}
    </ol>
  );
}

const LABELS: Record<TipoConversazione, { title: string; list: string; empty: string }> = {
  chat: { title: 'Conversazioni', list: 'Le mie conversazioni', empty: 'Nessuna conversazione.' },
  atto: { title: 'I tuoi atti', list: 'I miei atti', empty: 'Nessun atto.' },
};

/** Chat classica (`chat`) o atti con l'intervista (`atto`): stessa pagina, elenchi separati. */
export function Assistant({ mode }: { mode: TipoConversazione }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const location = useLocation();
  const [converting, setConverting] = useState(false);
  const attachInput = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<LlmStatus | null>(null);
  const [list, setList] = useState<ConversationSummary[] | null>(null);
  const [detail, setDetail] = useState<ConversationDetail | null>(null);
  const [interview, setInterview] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  // Giro in corso della conversazione a video, dal canale live del server (null = modello libero).
  const [live, setLive] = useState<LiveRun | null>(null);
  const liveRef = useRef<LiveRun | null>(null);
  // Messaggi in coda sul server.
  const [queue, setQueue] = useState<QueuedMessage[]>([]);
  const running = live !== null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running]);
  const [stopping, setStopping] = useState(false);
  const shown = useRef<string | null>(null);
  shown.current = detail?.id ?? null;
  // Messaggio in scrittura salvato sul server man mano (non si perde ricaricando o cambiando PC).
  const drafts = useRef(createDraftSaver(saveDraft, 700));
  const detailRef = useRef(detail);
  detailRef.current = detail;
  const inputRef = useRef('');
  inputRef.current = input;
  // Chat creata (o riaperta) per il testo che si sta scrivendo: all'apertura resta quel testo.
  const adopted = useRef<string | null>(null);
  const creating = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  const reloadList = useCallback(
    () =>
      listConversations(mode)
        .then((l) => {
          setList(sortConversations(l));
          return l;
        })
        .catch((e: unknown) => {
          setError(errorText(e));
          return [] as ConversationSummary[];
        }),
    [mode],
  );

  // Canale live: coda, giro in corso (anche partito da un'altra scheda o dalla coda a pagina chiusa), fine ed errori.
  // Si ricollega da solo; all'apertura la conversazione si ricarica (può essere cambiata mentre si era scollegati).
  const convId = detail?.id ?? null;
  useEffect(() => {
    if (!convId) return;
    const stop = new AbortController();
    const set = (r: LiveRun | null) => {
      liveRef.current = r;
      setLive(r);
    };
    setQueue([]);
    const refresh = () =>
      getConversation(convId)
        .then((d) => {
          if (shown.current === convId) setDetail(d);
        })
        .catch(() => undefined);
    const onEvent = (e: AssistantStreamEvent) => {
      if (e.tipo === 'coda') setQueue(e.coda);
      else if (e.tipo === 'giro') set(fromRun(e.giro, Date.now()));
      else if (e.tipo === 'fine' || e.tipo === 'errore') {
        set(null);
        setStopping(false);
        if (e.tipo === 'errore') setError(e.messaggio);
        void refresh();
        void reloadList();
      } else if (liveRef.current) set(applyEvent(liveRef.current, e, Date.now()));
    };
    void (async () => {
      while (!stop.signal.aborted) {
        set(null);
        let first = true;
        try {
          await followConversation(
            convId,
            (e) => {
              onEvent(e);
              if (first) {
                first = false;
                void refresh();
              }
            },
            stop.signal,
          );
        } catch (e) {
          // Conversazione cancellata o sessione scaduta: niente da seguire.
          if (e instanceof ApiError && (e.status === 401 || e.status === 404)) return;
        }
        if (!stop.signal.aborted) await new Promise((r) => setTimeout(r, 2000));
      }
    })();
    return () => stop.abort();
  }, [convId, reloadList]);

  // Conversazione aperta: torna il suo messaggio in scrittura; uscendo (o chiudendo la pagina) si salva subito.
  useEffect(() => {
    if (!convId) return;
    const open = draftOnOpen({ adopted: adopted.current === convId, server: detailRef.current?.bozza ?? '', typed: inputRef.current });
    adopted.current = null;
    drafts.current.known(convId, detailRef.current?.bozza ?? '');
    setInput(open.text);
    if (open.save) drafts.current.change(convId, open.text);
    const flush = () => drafts.current.flush();
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('beforeunload', flush);
      flush();
    };
  }, [convId]);

  const wanted = params.get('c');
  useEffect(() => {
    getLlmStatus()
      .then(setStatus)
      .catch(() => setStatus(null));
    void reloadList().then((l) => {
      if (wanted && l.some((c) => c.id === wanted)) {
        // Note di una trasformazione in atto (documenti non caricati), passate con la navigazione.
        const carried = (location.state as { notes?: string[] } | null)?.notes ?? [];
        void open(wanted).then(() => setNotes(carried));
      }
      else if (mode === 'atto' && l.length === 0) setInterview(true);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloadList]);

  // Link con ?c= mentre la pagina è già aperta (es. dalla home o da un'altra conversazione).
  useEffect(() => {
    if (wanted && list && wanted !== shown.current && list.some((c) => c.id === wanted)) void open(wanted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);

  useEffect(() => {
    end.current?.scrollIntoView?.({ behavior: 'smooth' });
  }, [detail?.messaggi.length, running]);

  async function open(id: string) {
    setError(null);
    setNotes([]);
    setInterview(false);
    setConverting(false);
    try {
      setDetail(await getConversation(id));
    } catch (e) {
      setError(errorText(e));
    }
  }

  /** Chat aperta o, se non c'è ancora, creata adesso (primo messaggio o primo allegato). */
  const ensureChat = async (): Promise<ConversationDetail> => {
    if (detail) return detail;
    const c = await createChat();
    adopted.current = c.id;
    setDetail(c);
    // In elenco subito, non solo a risposta finita.
    void reloadList();
    return c;
  };

  const attach = async (file: File) => {
    if (file.size > MAX_FILE_BYTES) {
      setError('File oltre 20 MB.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const c = await ensureChat();
      await addDocument(c.id, chatAttachment(file));
      setDetail(await getConversation(c.id));
      await reloadList();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  /** Trasforma la chat aperta in atto: documenti già caricati riassegnati, nuovi caricati, poi «I tuoi atti». */
  const convert = async (r: InterviewResult) => {
    if (!detail) return;
    setBusy(true);
    setError(null);
    try {
      const notes = await convertChat(detail.id, r, { convertToAct, addDocument: (id, d) => addDocument(id, d) });
      void navigate(`/atti?c=${detail.id}`, { state: { notes } });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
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
    if (!text || (!detail && mode !== 'chat')) return;
    setInput('');
    setError(null);
    // Sempre in coda sul server: parte subito se il modello è libero, altrimenti alla fine del giro in corso.
    // Risposta e avanzamento arrivano dal canale live.
    try {
      const c = await ensureChat();
      await enqueueMessage(c.id, text);
      // Inviato: è in cronologia, la casella riparte vuota anche sugli altri PC.
      drafts.current.change(c.id, '');
    } catch (err) {
      setError(errorText(err));
      setInput(text);
    }
  };

  const interrupt = () => {
    if (!detail) return;
    setStopping(true);
    interruptConversation(detail.id).catch((err: unknown) => {
      setStopping(false);
      // 409: la risposta sta finendo o non è ancora partita; arriva comunque.
      if (!(err instanceof ApiError && err.status === 409)) setError(errorText(err));
    });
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
          <Title order={4}>{LABELS[mode].list}</Title>
          <Button
            size="xs"
            disabled={busy}
            onClick={() => {
              setNotes([]);
              setConverting(false);
              if (mode === 'atto') {
                setDetail(null);
                setInterview(true);
                return;
              }
              // Chat: si apre l'unica chat mai inviata (con il suo testo in scrittura), o ne nasce una.
              setInterview(false);
              void createChat()
                .then((c) => {
                  setDetail(c);
                  void reloadList();
                })
                .catch((err: unknown) => setError(errorText(err)));
            }}
          >
            Nuova
          </Button>
          {list === null && <Loader size="sm" />}
          {list?.length === 0 && (
            <Text size="sm" c="dimmed">
              {LABELS[mode].empty}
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
          <Title order={2}>{LABELS[mode].title}</Title>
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
          {mode === 'atto' && !interview && !detail && <Text c="dimmed">Scegli un atto o iniziane uno nuovo.</Text>}
          {converting && detail && (
            <Intervista
              busy={busy}
              title="Trasforma in atto"
              existing={detail.documenti.map((d) => ({ tipo: d.tipo, tipoLibero: d.tipoLibero ?? '' }))}
              onStart={(r) => void convert(r)}
              onCancel={() => setConverting(false)}
            />
          )}
          {!converting && (detail || mode === 'chat') && !interview && (
            <Stack>
              <Group justify="space-between">
                <Title order={3}>{detail?.titolo ?? 'Nuova conversazione'}</Title>
                {detail?.tipo === 'chat' && (
                  <Button size="xs" variant="light" disabled={busy || running} onClick={() => setConverting(true)}>
                    Trasforma in atto
                  </Button>
                )}
              </Group>
              {detail && actions && (detail.documenti.length > 0 || (detail.intervista?.documenti.length ?? 0) > 0) && (
                <DocumentiBar
                  documenti={detail.documenti}
                  azione={detail.intervista?.azione ?? 'parere'}
                  busy={busy || running}
                  actions={actions}
                  chat={detail.tipo === 'chat'}
                />
              )}
              <Paper p={0}>
                {detail &&
                  timeline(detail.messaggi, detail.giriFalliti).map((x) =>
                    'm' in x ? (
                      <Message key={x.m.id} m={x.m} convId={detail.id} canDownload={replyDownload} onDownload={() => void run(() => downloadMessageRtf(detail.id, x.m.id))} />
                    ) : (
                      <FailedRun key={x.g.id} convId={detail.id} g={x.g} />
                    ),
                  )}
              </Paper>
              {live && (
                <div aria-live="polite">
                  {pendingQuestion(live, detail?.messaggi ?? []) && (
                    <div style={bubble('user')}>
                      <strong>Tu</strong>
                      <div style={{ whiteSpace: 'pre-wrap' }}>{live.domanda}</div>
                    </div>
                  )}
                  {live.passi.length > 0 && (
                    <ul style={{ margin: 0, paddingLeft: '1.25rem', opacity: 0.7, fontSize: '0.875rem' }}>
                      {live.passi.map((p, i) => (
                        <li key={i}>{p}</li>
                      ))}
                    </ul>
                  )}
                  <RunDetail run={live} now={now} running />
                  {live.testo && live.revisione && (
                    <Text size="sm" c="dimmed" fs="italic">
                      Bozza: in revisione…
                    </Text>
                  )}
                  {live.testo ? (
                    <p style={{ whiteSpace: 'pre-wrap', opacity: live.revisione ? 0.6 : 1 }}>{live.testo}</p>
                  ) : (
                    <p>L&apos;assistente sta lavorando…</p>
                  )}
                </div>
              )}
              {detail && (running || queue.length > 0) && (
                <Paper withBorder p="xs">
                  {queue.length > 0 && (
                    <>
                      <Text size="sm" fw={600}>
                        In coda ({queue.length}): {running ? 'partono insieme alla fine della risposta in corso' : 'in attesa di essere inviati'}
                      </Text>
                      {queue.map((q) => (
                        <Group key={q.id} justify="space-between" wrap="nowrap" gap="xs">
                          <Text size="sm" style={{ whiteSpace: 'pre-wrap' }}>
                            {q.testo}
                          </Text>
                          <ActionIcon
                            variant="subtle"
                            color="gray"
                            aria-label="Togli dalla coda"
                            onClick={() => void dequeueMessage(detail.id, q.id).catch((err: unknown) => setError(errorText(err)))}
                          >
                            ✕
                          </ActionIcon>
                        </Group>
                      ))}
                    </>
                  )}
                  <Group mt={4}>
                    {queue.length > 0 && (
                      <Button size="compact-sm" onClick={() => void sendQueueNow(detail.id).catch((err: unknown) => setError(errorText(err)))}>
                        {running ? 'Interrompi e invia subito' : 'Invia ora'}
                      </Button>
                    )}
                    {running && (
                      <Button size="compact-sm" variant="light" color="red" loading={stopping} onClick={interrupt}>
                        Interrompi
                      </Button>
                    )}
                  </Group>
                </Paper>
              )}
              <div ref={end} />
              <form onSubmit={(e) => void send(e)} style={{ display: 'grid', gap: '0.5rem' }}>
                <Textarea
                  aria-label="Messaggio all'assistente"
                  autosize
                  minRows={3}
                  maxLength={8000}
                  value={input}
                  onChange={(e) => {
                    const v = e.currentTarget.value;
                    setInput(v);
                    if (detail) drafts.current.change(detail.id, v);
                    else if (mode === 'chat' && v.trim() && !creating.current) {
                      // Primo testo di una chat nuova: la chat nasce (o si riapre quella mai inviata) e il testo si salva lì.
                      creating.current = true;
                      ensureChat()
                        .catch((err: unknown) => setError(errorText(err)))
                        .finally(() => (creating.current = false));
                    }
                  }}
                  onKeyDown={onKey}
                  placeholder={
                    running
                      ? "L'assistente sta rispondendo: il messaggio va in coda (Invio per accodare)"
                      : "Scrivi all'assistente (Invio per inviare, Maiusc+Invio per andare a capo)"
                  }
                />
                <Group>
                  <Button type="submit" disabled={!input.trim()}>
                    {running ? 'Metti in coda' : 'Invia'}
                  </Button>
                  {mode === 'chat' && (
                    <>
                      <Button variant="default" disabled={busy || running} onClick={() => attachInput.current?.click()}>
                        Allega
                      </Button>
                      <input
                        ref={attachInput}
                        type="file"
                        accept={FILE_ACCEPT}
                        hidden
                        aria-label="Allegato"
                        onChange={(e) => {
                          const f = e.currentTarget.files?.[0];
                          e.currentTarget.value = '';
                          if (f) void attach(f);
                        }}
                      />
                    </>
                  )}
                </Group>
              </form>
            </Stack>
          )}
        </section>
      </Grid.Col>
    </Grid>
  );
}
