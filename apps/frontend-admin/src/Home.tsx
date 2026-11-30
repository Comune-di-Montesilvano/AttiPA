import { useEffect, useState } from 'react';
import { Alert, Loader, Stack, Table, Text, Title } from '@mantine/core';
import type { TinnInfo } from '@attipa/shared-types';
import { formatDateTime, getTinnInfo } from './api';

export function Home() {
  const [tinn, setTinn] = useState<TinnInfo | null>(null);
  const [tinnError, setTinnError] = useState<string | null>(null);

  useEffect(() => {
    getTinnInfo()
      .then(setTinn)
      .catch((e: unknown) => setTinnError(e instanceof Error ? e.message : String(e)));
  }, []);

  return (
    <Stack maw={720}>
      <Text>Redazione assistita di atti amministrativi.</Text>
      <Title order={2}>Contabilità Tinn</Title>
      {tinnError ? (
        <Alert color="red" role="alert">
          DB Tinn non disponibile: {tinnError}
        </Alert>
      ) : tinn ? (
        <Table w="auto" withRowBorders={false}>
          <Table.Tbody>
            <Table.Tr>
              <Table.Th>Backup del</Table.Th>
              <Table.Td>{formatDateTime(tinn.backupDate)}</Table.Td>
            </Table.Tr>
            <Table.Tr>
              <Table.Th>Ripristinato il</Table.Th>
              <Table.Td>{formatDateTime(tinn.restoredAt)}</Table.Td>
            </Table.Tr>
          </Table.Tbody>
        </Table>
      ) : (
        <Loader size="sm" />
      )}
    </Stack>
  );
}
