import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { Anchor, Badge, Button, FileInput, Group, Loader, Paper, Stack, Table, Text, Title } from '@mantine/core';
import { NORMATTIVA_NOTICE, type NormaDetail } from '@attipa/shared-types';
import { archiveNorma, errorText, formatDateTime, getNorma, uploadNorma } from '../api';
import { useIsAdmin } from '../admin';
import { DateField, ErrorAlert, useConfirm } from '../components';
import { itDate } from '../fonti-format';
import { latestOnly } from '../latest';
import { Markdown } from '../Markdown';
import { KIND_LABELS, NORMA_FILE_ACCEPT } from '../norme-format';

export function NormaDettaglio() {
  const [confirm, confirmModal] = useConfirm();
  const { id = '' } = useParams();
  const admin = useIsAdmin();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // ?data= dall'elenco: documento con sole versioni future, aperto alla data d'inizio.
  const [data, setData] = useState(() => params.get('data') ?? '');
  const [n, setN] = useState<NormaDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const take = useMemo(() => latestOnly(), []);

  const load = useCallback(async () => {
    setError(null);
    try {
      const r = await take(getNorma(id, data || undefined));
      if (!r.stale) setN(r.value);
    } catch (e) {
      setError(errorText(e));
      // Nessun testo alla data scelta: non resta a video quello della data precedente.
      setN((cur) => (cur ? { ...cur, versionId: null, validFrom: null, markdown: '', chunks: 0, embedded: 0 } : cur));
    }
  }, [id, data, take]);
  useEffect(() => {
    void load();
  }, [load]);

  const nuovaVersione = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const d = await uploadNorma(file, { documentId: id });
      navigate(`/norme/bozze/${d.id}`);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const archivia = async () => {
    if (!n || !(await confirm(`Archiviare «${n.title}»? Non sarà più cercato dall'assistente.`, 'Archivia'))) return;
    try {
      await archiveNorma(id);
      navigate('/norme');
    } catch (e) {
      setError(errorText(e));
    }
  };

  if (!n) {
    return (
      <Stack>
        <Anchor component={Link} to="/norme">
          ← Norme
        </Anchor>
        <ErrorAlert error={error} />
        {!error && <Loader size="sm" />}
      </Stack>
    );
  }

  return (
    <Stack>
      {confirmModal}
      <Anchor component={Link} to="/norme">
        ← Norme
      </Anchor>
      <Title order={2}>{n.title}</Title>
      <Group gap="xs">
        <Badge variant="light">{KIND_LABELS[n.kind]}</Badge>
        <Badge variant="outline">{n.source === 'normattiva' ? 'Normattiva' : 'caricato'}</Badge>
        {n.reference && <Text size="sm">{n.reference}</Text>}
      </Group>
      {n.source === 'normattiva' && (
        <Text size="xs" c="dimmed">
          {NORMATTIVA_NOTICE}
        </Text>
      )}
      <ErrorAlert error={error} />
      <Group align="end">
        <DateField label="Testo vigente al" description="vuoto = oggi" value={data} onChange={setData} />
        <Text size="sm" c="dimmed">
          {n.versionId ? `Versione in vigore dal ${itDate(n.validFrom)} · ${n.chunks} passaggi indicizzati, ${n.embedded} con embedding` : 'Nessuna versione pubblicata alla data.'}
        </Text>
      </Group>

      <Title order={3}>Versioni</Title>
      <Table striped>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Stato</Table.Th>
            <Table.Th>Vigente dal</Table.Th>
            <Table.Th>Caricata</Table.Th>
            <Table.Th>Pubblicata</Table.Th>
            <Table.Th />
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {n.versions.map((v) => (
            <Table.Tr key={v.id}>
              <Table.Td>
                <Badge size="sm" color={v.status === 'draft' ? 'orange' : v.id === n.versionId ? 'green' : 'gray'}>
                  {v.status === 'draft' ? 'bozza' : v.id === n.versionId ? 'in vigore' : 'pubblicata'}
                </Badge>
              </Table.Td>
              <Table.Td>{itDate(v.validFrom)}</Table.Td>
              <Table.Td>{formatDateTime(v.createdAt)}</Table.Td>
              <Table.Td>{formatDateTime(v.publishedAt)}</Table.Td>
              <Table.Td>
                {admin && v.status === 'draft' && (
                  <Anchor component={Link} to={`/norme/bozze/${v.id}`} size="sm">
                    Rivedi
                  </Anchor>
                )}
                {v.status === 'published' && (
                  <Anchor component={Link} to={`/testi/${v.id}`} size="sm">
                    Leggi · originale
                  </Anchor>
                )}
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>

      {admin && (
        <Paper withBorder p="md">
          <Group align="end">
            {n.source === 'upload' && (
              <>
                <FileInput label="Nuova versione del testo" placeholder="Scegli il file" accept={NORMA_FILE_ACCEPT} value={file} onChange={setFile} clearable w={320} />
                <Button onClick={() => void nuovaVersione()} loading={busy} disabled={!file}>
                  Carica
                </Button>
              </>
            )}
            <Button color="red" variant="subtle" onClick={() => void archivia()}>
              Archivia
            </Button>
          </Group>
        </Paper>
      )}

      {n.versionId && (
        <Paper withBorder p="md">
          <Markdown text={n.markdown} />
        </Paper>
      )}
    </Stack>
  );
}
