import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Alert, Anchor, Badge, Button, Checkbox, FileInput, Group, Loader, Modal, Paper, Select, Stack, Table, Text, TextInput, Title } from '@mantine/core';
import { NORMATTIVA_NOTICE, type DocumentKind, type NormaSearchResult, type NormaSummary, type NormaSyncStarted } from '@attipa/shared-types';
import { addNormattiva, errorText, listNorme, searchNorme, syncNormattiva, uploadNorma } from '../api';
import { excludedLine, scopeLabel } from '../context-format';
import { useIsAdmin } from '../admin';
import { DateField, ErrorAlert } from '../components';
import { itDate, todayIso } from '../fonti-format';
import { latestOnly } from '../latest';
import { KIND_LABELS, NORMA_FILE_ACCEPT } from '../norme-format';
import { queuedText } from '../catalog-format';

const KIND_FILTER: DocumentKind[] = ['legge', 'regolamento', 'piano'];

export function Norme() {
  const admin = useIsAdmin();
  const [data, setData] = useState(todayIso);
  const [kind, setKind] = useState<string | null>(null);
  const [rows, setRows] = useState<NormaSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [modal, setModal] = useState<'normattiva' | 'upload' | null>(null);
  const [sync, setSync] = useState<NormaSyncStarted | null>(null);
  const [syncing, setSyncing] = useState(false);
  const take = useMemo(() => latestOnly(), []);

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await take(listNorme({ kind: (kind as DocumentKind | null) ?? undefined, data: data || undefined }));
      if (!r.stale) setRows(r.value);
    } catch (e) {
      setError(errorText(e));
    }
  }, [data, kind, take]);
  useEffect(() => {
    void load();
  }, [load]);

  const aggiorna = async () => {
    setSyncing(true);
    setError(null);
    try {
      setSync(await syncNormattiva());
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSyncing(false);
    }
  };

  return (
    <Stack>
      <Title order={2}>Norme</Title>
      <Text c="dimmed" size="sm">
        Leggi da Normattiva, regolamenti e piani dell'ente: il testo vigente alla data è quello usato dall'assistente.
      </Text>
      <Text c="dimmed" size="xs">
        {NORMATTIVA_NOTICE}
      </Text>
      <Group align="end">
        <DateField label="Vigenti al" value={data} onChange={setData} />
        <Select
          label="Tipo"
          placeholder="Tutti"
          clearable
          data={KIND_FILTER.map((k) => ({ value: k, label: KIND_LABELS[k] }))}
          value={kind}
          onChange={setKind}
        />
        {admin && (
          <>
            <Button variant="light" onClick={() => setModal('normattiva')}>
              Aggiungi legge
            </Button>
            <Button variant="light" onClick={() => setModal('upload')}>
              Carica regolamento o piano
            </Button>
            <Button variant="default" onClick={() => void aggiorna()} loading={syncing}>
              Aggiorna da Normattiva
            </Button>
          </>
        )}
      </Group>
      {sync && (
        <Alert color="blue" withCloseButton onClose={() => setSync(null)}>
          Aggiornamento avviato: {sync.leggi} leggi in coda. L'avanzamento e gli eventuali errori sono nella pagina{' '}
          <Anchor component={Link} to="/catalogo-leggi">
            Catalogo leggi
          </Anchor>
          .
        </Alert>
      )}
      <ErrorAlert error={error} />
      {!rows && !error && <Loader size="sm" />}
      {rows && rows.length === 0 && <Text c="dimmed">Nessun documento.</Text>}
      {rows && rows.length > 0 && (
        <Table striped>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Titolo</Table.Th>
              <Table.Th>Tipo</Table.Th>
              <Table.Th>Estremi</Table.Th>
              <Table.Th>Vigente dal</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {rows.map((n) => (
              <Table.Tr key={n.id}>
                <Table.Td>
                  <Anchor component={Link} to={n.versionId || !n.nextFrom ? `/norme/${n.id}` : `/norme/${n.id}?data=${n.nextFrom}`}>
                    {n.title}
                  </Anchor>
                  {n.draft && (
                    <Badge ml="xs" size="xs" variant="outline" color="orange">
                      bozza
                    </Badge>
                  )}
                </Table.Td>
                <Table.Td>{KIND_LABELS[n.kind]}</Table.Td>
                <Table.Td>{n.reference || '—'}</Table.Td>
                <Table.Td>{n.validFrom ? itDate(n.validFrom) : n.nextFrom ? `dal ${itDate(n.nextFrom)} (non ancora in vigore)` : 'non pubblicato'}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <Ricerca data={data} />
      {modal === 'normattiva' && <NormattivaModal onClose={() => setModal(null)} />}
      {modal === 'upload' && <UploadModal onClose={() => setModal(null)} />}
    </Stack>
  );
}

function Ricerca({ data }: { data: string }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState<NormaSearchResult | null>(null);
  const [includi, setIncludi] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const cerca = async () => {
    setBusy(true);
    setError(null);
    try {
      setRes(await searchNorme({ q: q.trim(), data: data || undefined, limit: '10', includi: includi.join(',') || undefined }));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Paper withBorder p="md">
      <Stack gap="sm">
        <Title order={3}>Ricerca di prova</Title>
        <Text size="sm" c="dimmed">
          Gli stessi passaggi che trova l'assistente, alla data indicata sopra.
        </Text>
        <Group align="end">
          <TextInput
            label="Domanda"
            placeholder="es. incentivi per funzioni tecniche"
            value={q}
            onChange={(e) => setQ(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && q.trim().length >= 2) void cerca();
            }}
            w={420}
          />
          <Button onClick={() => void cerca()} loading={busy} disabled={q.trim().length < 2}>
            Cerca
          </Button>
        </Group>
        <Checkbox.Group label="Cerca anche in" value={includi} onChange={setIncludi}>
          <Group mt={4}>
            <Checkbox value="allegati" label="Allegati" />
            <Checkbox value="transitorie" label="Norme transitorie e finali" />
          </Group>
        </Checkbox.Group>
        <ErrorAlert error={error} />
        {res && res.hits.length === 0 && <Text c="dimmed">Nessun passaggio trovato.</Text>}
        {res && excludedLine(res.excluded) && (
          <Text size="sm" c="dimmed">
            {excludedLine(res.excluded)}
          </Text>
        )}
        {res?.hits.map((h, i) => (
          <Paper key={`${h.versionId}-${i}`} withBorder p="sm">
            <Group gap="xs">
              <Anchor component={Link} to={`/norme/${h.documentId}`} fw={500}>
                {h.title}
              </Anchor>
              <Text size="xs" c="dimmed">
                {h.heading}
              </Text>
              {scopeLabel(h.scope, h.annex) && (
                <Badge size="xs" variant="outline" color="grape">
                  {scopeLabel(h.scope, h.annex)}
                </Badge>
              )}
              {h.matchedBy.map((m) => (
                <Badge key={m} size="xs" variant="light">
                  {m}
                </Badge>
              ))}
            </Group>
            <Text size="sm" style={{ whiteSpace: 'pre-wrap' }} lineClamp={6}>
              {h.text}
            </Text>
          </Paper>
        ))}
      </Stack>
    </Paper>
  );
}

function NormattivaModal({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [ref, setRef] = useState('');
  const [reference, setReference] = useState('');
  const [queued, setQueued] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const n = await addNormattiva(ref.trim(), reference.trim() || undefined);
      if ('stato' in n) setQueued(queuedText(n));
      else navigate(`/norme/${n.id}`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened onClose={onClose} title="Aggiungi legge da Normattiva">
      <Stack>
        <TextInput
          label="URN o link Normattiva"
          placeholder="urn:nir:stato:decreto.legislativo:2000-08-18;267"
          value={ref}
          onChange={(e) => setRef(e.currentTarget.value)}
          required
        />
        <TextInput label="Estremi" description="vuoto = ricavati dall'URN" value={reference} onChange={(e) => setReference(e.currentTarget.value)} />
        <ErrorAlert error={error} />
        {queued && <Alert color="blue">{queued}</Alert>}
        <Group justify="end">
          <Button variant="default" onClick={onClose}>
            Annulla
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={!ref.trim()}>
            Aggiungi
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function UploadModal({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState<'regolamento' | 'piano'>('regolamento');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const d = await uploadNorma(file, { kind });
      navigate(`/norme/bozze/${d.id}`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened onClose={onClose} title="Carica regolamento o piano">
      <Stack>
        <Text size="sm" c="dimmed">
          Il file diventa una bozza in Markdown da rivedere e pubblicare. Per il testo di una fonte dell'ente (statuto,
          PIAO, DUP…) caricarlo dalla pagina della fonte, così resta collegato alla versione.
        </Text>
        <FileInput label="File" placeholder="PDF, DOCX, ODT, RTF…" accept={NORMA_FILE_ACCEPT} value={file} onChange={setFile} required clearable />
        <Select
          label="Tipo"
          data={[
            { value: 'regolamento', label: KIND_LABELS.regolamento },
            { value: 'piano', label: KIND_LABELS.piano },
          ]}
          value={kind}
          onChange={(v) => v && setKind(v as 'regolamento' | 'piano')}
          allowDeselect={false}
        />
        <ErrorAlert error={error} />
        <Group justify="end">
          <Button variant="default" onClick={onClose}>
            Annulla
          </Button>
          <Button onClick={() => void save()} loading={busy} disabled={!file}>
            Carica
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
