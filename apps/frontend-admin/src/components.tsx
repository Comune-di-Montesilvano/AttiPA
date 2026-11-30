import { Alert } from '@mantine/core';
import { DateInput } from '@mantine/dates';
import { parseItDate } from './fonti-format';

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
