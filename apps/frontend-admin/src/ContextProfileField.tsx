import { NumberInput, Select, SimpleGrid, Stack, Text } from '@mantine/core';
import type { ContextPreset, ContextProfile } from '@attipa/shared-types';
import { CONTEXT_FIELDS, PRESET_OPTIONS, profileForPreset } from './context-format';

/** Scelta del profilo di contesto: preset con spiegazione, valori a mano con «personalizzato». */
export function ContextProfileField({
  value,
  onChange,
  label = 'Profilo di contesto',
  disabled = false,
}: {
  value: ContextProfile;
  onChange: (p: ContextProfile) => void;
  label?: string;
  disabled?: boolean;
}) {
  const option = PRESET_OPTIONS.find((o) => o.value === value.preset);
  return (
    <Stack gap="xs">
      <Select
        label={label}
        data={PRESET_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
        value={value.preset}
        onChange={(v) => v && onChange(profileForPreset(v as ContextPreset, value))}
        allowDeselect={false}
        disabled={disabled}
        w={260}
      />
      {option && (
        <Text size="sm" c="dimmed">
          {option.description}
        </Text>
      )}
      {value.preset === 'personalizzato' && (
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          {CONTEXT_FIELDS.map((f) => (
            <NumberInput
              key={f.key}
              label={f.label}
              description={`Da ${f.min} a ${f.max}`}
              min={f.min}
              max={f.max}
              clampBehavior="strict"
              allowDecimal={false}
              value={value[f.key]}
              onChange={(v) => typeof v === 'number' && onChange({ ...value, [f.key]: v })}
              disabled={disabled}
            />
          ))}
        </SimpleGrid>
      )}
    </Stack>
  );
}
