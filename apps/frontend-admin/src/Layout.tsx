import { Suspense } from 'react';
import { NavLink as RouterLink, Outlet, useLocation } from 'react-router';
import { AppShell, Burger, Button, Group, Loader, NavLink, Text, Title } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { navItems } from './nav';
import { AdminContext } from './admin';
import type { Session } from './session';

export function Layout({ session, version, onLogout }: { session: Session; version: string; onLogout: () => void }) {
  const [opened, { toggle, close }] = useDisclosure();
  const { pathname } = useLocation();
  const active = (path: string) => (path === '/' ? pathname === '/' : pathname === path || pathname.startsWith(`${path}/`));

  return (
    <AdminContext.Provider value={session.role === 'admin'}>
      <AppShell header={{ height: 56 }} navbar={{ width: 230, breakpoint: 'sm', collapsed: { mobile: !opened } }} padding="md">
        <AppShell.Header>
          <Group h="100%" px="md" justify="space-between">
            <Group>
              <Burger opened={opened} onClick={toggle} hiddenFrom="sm" size="sm" aria-label="Menu" />
              <Title order={3}>AttiPA</Title>
            </Group>
            <Group gap="xs">
              <Text size="sm">
                {session.displayName}
                {session.role === 'admin' ? ' (amministratore)' : ''}
              </Text>
              <Button variant="subtle" size="xs" onClick={onLogout}>
                Esci
              </Button>
            </Group>
          </Group>
        </AppShell.Header>
        <AppShell.Navbar p="xs">
          <AppShell.Section grow>
            {navItems(session.role).map((i) => (
              <NavLink key={i.path} component={RouterLink} to={i.path} label={i.label} active={active(i.path)} onClick={close} />
            ))}
          </AppShell.Section>
          <AppShell.Section>
            <Text size="xs" c="dimmed" px="sm">
              Versione {version}
            </Text>
          </AppShell.Section>
        </AppShell.Navbar>
        <AppShell.Main>
          <Suspense fallback={<Loader size="sm" />}>
            <Outlet />
          </Suspense>
        </AppShell.Main>
      </AppShell>
    </AdminContext.Provider>
  );
}
