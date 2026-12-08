import { useCallback, useState, type ReactNode } from 'react';
import { Alert, Button, Group, Modal, Text } from '@mantine/core';
import { DateInput } from '@mantine/dates';
import { parseItDate } from './fonti-format';

interface Pending {
  message: string;
  action: string;
  resolve: (ok: boolean) => void;
}

/**
 * Conferma in un modale Mantine al posto di `window.confirm`: `await confirm('Cancellare…?', 'Cancella')`.
 * Il secondo elemento va messo nel JSX della pagina.
 */
export function useConfirm(): [(message: string, action?: string) => Promise<boolean>, ReactNode] {
  const [pending, setPending] = useState<Pending | null>(null);
  const confirm = useCallback(
    (message: string, action = 'Conferma') => new Promise<boolean>((resolve) => setPending({ message, action, resolve })),
    [],
  );
  const close = (ok: boolean) => {
    pending?.resolve(ok);
    setPending(null);
  };
  const modal = (
    <Modal opened={pending !== null} onClose={() => close(false)} title="Conferma" centered>
      <Text mb="md">{pending?.message}</Text>
      <Group justify="flex-end">
        <Button variant="default" onClick={() => close(false)}>
          Annulla
        </Button>
        <Button color="red" onClick={() => close(true)} data-autofocus>
          {pending?.action}
        </Button>
      </Group>
    </Modal>
  );
  return [confirm, modal];
}

/** Data in GG/MM/AAAA nell'interfaccia, AAAA-MM-GG nel valore ('' = vuota). */
export function DateField(props: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  required?: boolean;
  description?: string;
  disabled?: boolean;
}) {
  return (
    <DateInput
      label={props.label}
      description={props.description}
      value={props.value || null}
      onChange={(v) => props.onChange(v ?? '')}
      valueFormat="DD/MM/YYYY"
      dateParser={parseItDate}
      placeholder="GG/MM/AAAA"
      clearable={!props.required}
      required={props.required}
      disabled={props.disabled}
    />
  );
}

export function ErrorAlert({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <Alert color="red" role="alert">
      {error}
    </Alert>
  );
}
