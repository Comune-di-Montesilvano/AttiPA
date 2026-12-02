import { useEffect, useState } from 'react';
import { Alert, Button, Group, Loader, NumberInput, Stack, Text, Title } from '@mantine/core';
import { RETENTION_LIMITS, type ContextProfile } from '@attipa/shared-types';
import { errorText, getAssistantSettings, getRetention, putAssistantSettings, saveRetention } from '../api';
import { useIsAdmin } from '../admin';
import { ErrorAlert } from '../components';
import { ContextProfileField } from '../ContextProfileField';

/** Quanto testo riceve il modello dell'assistente (e i token MCP senza un profilo proprio) e per quanto si tengono le conversazioni. */
export function ImpostazioniAssistente() {
  const admin = useIsAdmin();
  const [profile, setProfile] = useState<ContextProfile | null>(null);
  const [mesi, setMesi] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([getAssistantSettings(), getRetention()])
      .then(([p, r]) => {
        setProfile(p);
        setMesi(r.mesi);
      })
      .catch((e: unknown) => setError(errorText(e)));
  }, []);

  const save = async () => {
    if (!profile || mesi === null) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      setProfile(await putAssistantSettings(profile));
      setMesi((await saveRetention({ mesi })).mesi);
      setSaved(true);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (!profile || mesi === null) return error ? <ErrorAlert error={error} /> : <Loader size="sm" />;

  return (
    <Stack maw={760}>
      <Title order={2}>Impostazioni assistente</Title>
      <Text size="sm">
        Quanto testo delle norme e della conversazione arriva al modello a ogni richiesta: dipende dalla finestra di contesto del modello configurato.
        Vale per l&apos;assistente e per i token MCP che non hanno un profilo proprio.
      </Text>
      {!admin && <Text c="dimmed">Solo gli amministratori possono modificare queste impostazioni.</Text>}
      <ErrorAlert error={error} />
      <ContextProfileField
        value={profile}
        onChange={(p) => {
          setProfile(p);
          setSaved(false);
        }}
        disabled={!admin}
      />
      <NumberInput
        label="Conservazione conversazioni (mesi)"
        description="Le conversazioni non fissate senza attività da più mesi vengono cancellate ogni notte, con i loro documenti."
        min={RETENTION_LIMITS[0]}
        max={RETENTION_LIMITS[1]}
        allowDecimal={false}
        clampBehavior="strict"
        value={mesi}
        onChange={(v) => {
          setMesi(typeof v === 'number' ? v : RETENTION_LIMITS[0]);
          setSaved(false);
        }}
        disabled={!admin}
        maw={260}
      />
      {admin && (
        <Group>
          <Button onClick={() => void save()} loading={busy}>
            Salva
          </Button>
        </Group>
      )}
      {saved && (
        <Alert color="green" role="status">
          Impostazioni salvate.
        </Alert>
      )}
    </Stack>
  );
}
