import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Anchor, Badge, Button, Group, Loader, Paper, Stack, Text, Title } from '@mantine/core';
import type { NormaTesto } from '@attipa/shared-types';
import { apriOriginale, errorText, getTesto } from '../api';
import { ErrorAlert } from '../components';
import { itDate } from '../fonti-format';
import { Markdown } from '../Markdown';
import { KIND_LABELS } from '../norme-format';

/** Testo di una versione precisa (es. quella in vigore alla data di un atto) e il suo file originale: per tutti. */
export function TestoVersione() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [t, setT] = useState<NormaTesto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setT(null);
    setError(null);
    getTesto(id)
      .then(setT)
      .catch((e: unknown) => setError(errorText(e)));
  }, [id]);

  const originale = async () => {
    if (!t?.original) return;
    setBusy(true);
    setError(null);
    try {
      await apriOriginale(t.id, t.original);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack>
      <Anchor component="button" type="button" size="sm" onClick={() => void navigate(-1)} style={{ alignSelf: 'flex-start' }}>
        ← Indietro
      </Anchor>
      <ErrorAlert error={error} />
      {!t && !error && <Loader size="sm" />}
      {t && (
        <>
          <Title order={2}>{t.title}</Title>
          <Group gap="xs">
            <Badge variant="light">{KIND_LABELS[t.kind]}</Badge>
            {t.status === 'draft' && <Badge color="orange">bozza</Badge>}
            {t.reference && <Text size="sm">{t.reference}</Text>}
            {t.validFrom && <Text size="sm">· testo in vigore dal {itDate(t.validFrom)}</Text>}
          </Group>
          <Group gap="xs">
            {t.original && (
              <Button size="xs" variant="light" onClick={() => void originale()} loading={busy}>
                {t.original.type === 'pdf' ? 'Apri il PDF originale' : `Scarica l'originale (${t.original.name})`}
              </Button>
            )}
            <Anchor component={Link} to={`/norme/${t.documentId}`} size="sm">
              tutte le versioni
            </Anchor>
          </Group>
          <Paper withBorder p="md">
            {t.markdown.trim() ? <Markdown text={t.markdown} /> : <Text c="dimmed">Testo vuoto.</Text>}
          </Paper>
        </>
      )}
    </Stack>
  );
}
