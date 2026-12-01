import { useEffect, useState } from 'react';
import { Alert, Button, Group, Loader, Stack, Text, Title } from '@mantine/core';
import type { ContextProfile } from '@attipa/shared-types';
import { errorText, getAssistantSettings, putAssistantSettings } from '../api';
import { useIsAdmin } from '../admin';
import { ErrorAlert } from '../components';
import { ContextProfileField } from '../ContextProfileField';

/** Quanto testo delle norme riceve il modello dell'assistente (e i token MCP senza un profilo proprio). */
export function ImpostazioniAssistente() {
  const admin = useIsAdmin();
  const [profile, setProfile] = useState<ContextProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    getAssistantSettings()
      .then(setProfile)
      .catch((e: unknown) => setError(errorText(e)));
  }, []);

  const save = async () => {
    if (!profile) return;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      setProfile(await putAssistantSettings(profile));
      setSaved(true);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (!profile) return error ? <ErrorAlert error={error} /> : <Loader size="sm" />;

  return (
    <Stack maw={760}>
      <Title order={2}>Impostazioni assistente</Title>
      <Text size="sm">
        Quanto testo delle norme arriva al modello a ogni ricerca o lettura: dipende dalla finestra di contesto del modello configurato.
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
