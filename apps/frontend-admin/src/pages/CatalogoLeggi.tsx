import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { Alert, Anchor, Badge, Button, Group, Loader, Paper, Stack, Table, Text, TextInput, Title } from '@mantine/core';
import { NORMATTIVA_NOTICE, type CatalogResponse } from '@attipa/shared-types';
import { addNormattiva, archiveNorma, errorText, formatDateTime, getCatalogoLeggi, retryCatalogoLeggi } from '../api';
import { useIsAdmin } from '../admin';
import { ErrorAlert } from '../components';
import { groupByArea, queuedText, statusColor, statusLabel } from '../catalog-format';

/** Aggiornamento automatico mentre ci sono download in coda. */
const REFRESH_MS = 15_000;

export function CatalogoLeggi() {
  const admin = useIsAdmin();
  const [cat, setCat] = useState<CatalogResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [ref, setRef] = useState('');
  const [busy, setBusy] = useState<'riprova' | 'aggiungi' | null>(null);

  const load = useCallback(async () => {
    try {
      setCat(await getCatalogoLeggi());
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const pending = (cat?.coda.in_coda ?? 0) + (cat?.coda.in_corso ?? 0);
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(t);
  }, [pending, load]);

  const act = async (kind: 'riprova' | 'aggiungi', fn: () => Promise<string>) => {
    setBusy(kind);
    setError(null);
    setNotice(null);
    try {
      setNotice(await fn());
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  const riprova = () => act('riprova', async () => `Download rimessi in coda: ${(await retryCatalogoLeggi()).rimessi}.`);
  const aggiungi = () =>
    act('aggiungi', async () => {
      const n = await addNormattiva(ref.trim());
      setRef('');
      return 'stato' in n ? queuedText(n) : `Aggiunta: ${n.reference || n.title}.`;
    });
  const archivia = async (id: string) => {
    setError(null);
    try {
      await archiveNorma(id);
      await load();
    } catch (e) {
      setError(errorText(e));
    }
  };

  return (
    <Stack>
      <Title order={2}>Catalogo leggi</Title>
      <Text c="dimmed" size="sm">
        Leggi statali di base per il tipo di ente, scaricate da Normattiva in automatico e aggiornate ogni giorno; le leggi abrogate
        restano fuori dalla ricerca dell'assistente.
      </Text>
      <Text c="dimmed" size="xs">
        {NORMATTIVA_NOTICE}
      </Text>
      {cat && !cat.enteTipo && (
        <Alert color="yellow">Tipo di ente non impostato (pagina Ente): è mostrato tutto il catalogo e nessuna legge viene scaricata in automatico.</Alert>
      )}
      {cat && (
        <Group gap="xs">
          <Badge variant="light" color="blue">
            In coda: {cat.coda.in_coda}
          </Badge>
          <Badge variant="light" color="blue">
            In download: {cat.coda.in_corso}
          </Badge>
          <Badge variant="light" color={cat.coda.errore ? 'red' : 'gray'}>
            Errori: {cat.coda.errore}
          </Badge>
          {admin && (
            <Button size="xs" variant="default" onClick={() => void riprova()} loading={busy === 'riprova'} disabled={!cat.coda.errore}>
              Riprova errori
            </Button>
          )}
        </Group>
      )}
      {admin && (
        <Group align="end">
          <TextInput
            label="Aggiungi per URN o permalink"
            placeholder="urn:nir:stato:legge:1990-08-07;241"
            value={ref}
            onChange={(e) => setRef(e.currentTarget.value)}
            w={460}
          />
          <Button onClick={() => void aggiungi()} loading={busy === 'aggiungi'} disabled={!ref.trim()}>
            Aggiungi
          </Button>
        </Group>
      )}
      {notice && (
        <Alert color="blue" withCloseButton onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      <ErrorAlert error={error} />
      {!cat && !error && <Loader size="sm" />}
      {cat && cat.scaricateDallAssistente.length > 0 && (
        <Paper withBorder p="md">
          <Title order={4}>Scaricate dall'assistente</Title>
          <Table>
            <Table.Tbody>
              {cat.scaricateDallAssistente.map((d) => (
                <Table.Tr key={d.documentId}>
                  <Table.Td w={140}>{d.estremi}</Table.Td>
                  <Table.Td>
                    <Anchor component={Link} to={`/norme/${d.documentId}`}>
                      {d.titolo}
                    </Anchor>
                  </Table.Td>
                  <Table.Td w={140}>{formatDateTime(d.creato)}</Table.Td>
                  {admin && (
                    <Table.Td w={100}>
                      <Button size="xs" variant="subtle" color="red" onClick={() => void archivia(d.documentId)}>
                        Archivia
                      </Button>
                    </Table.Td>
                  )}
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Paper>
      )}
      {cat &&
        groupByArea(cat.voci).map((g) => (
          <Paper key={g.area} withBorder p="md">
            <Title order={4}>{g.label}</Title>
            <Table>
              <Table.Tbody>
                {g.voci.map((v) => (
                  <Table.Tr key={v.key}>
                    <Table.Td w={140}>{v.estremi}</Table.Td>
                    <Table.Td>
                      {v.documentId ? (
                        <Anchor component={Link} to={`/norme/${v.documentId}`}>
                          {v.titolo}
                        </Anchor>
                      ) : (
                        v.titolo
                      )}
                      {v.errore && (
                        <Text size="xs" c="red">
                          {v.errore}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td w={130}>
                      <Badge size="sm" variant="light" color={statusColor(v.stato)}>
                        {statusLabel(v.stato)}
                      </Badge>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Paper>
        ))}
    </Stack>
  );
}
