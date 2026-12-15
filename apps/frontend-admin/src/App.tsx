import { lazy, useEffect, useState, type FormEvent } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router';
import { Alert, Button, Container, PasswordInput, Stack, Text, TextInput, Title } from '@mantine/core';
import { SESSION_EXPIRED_EVENT, getVersion, login } from './api';
import { clearSession, loadSession, saveSession, sessionFromLogin, type Session } from './session';
import { Layout } from './Layout';
import { Home } from './Home';

// Pagine caricate alla prima apertura: il bundle iniziale resta piccolo.
const Assistant = lazy(() => import('./Assistant').then((m) => ({ default: m.Assistant })));
const McpTokens = lazy(() => import('./McpTokens').then((m) => ({ default: m.McpTokens })));
const Ente = lazy(() => import('./pages/Ente').then((m) => ({ default: m.Ente })));
const Fonti = lazy(() => import('./pages/Fonti').then((m) => ({ default: m.Fonti })));
const FonteDettaglio = lazy(() => import('./pages/FonteDettaglio').then((m) => ({ default: m.FonteDettaglio })));
const Norme = lazy(() => import('./pages/Norme').then((m) => ({ default: m.Norme })));
const CatalogoLeggi = lazy(() => import('./pages/CatalogoLeggi').then((m) => ({ default: m.CatalogoLeggi })));
const NormaDettaglio = lazy(() => import('./pages/NormaDettaglio').then((m) => ({ default: m.NormaDettaglio })));
const TestoVersione = lazy(() => import('./pages/TestoVersione').then((m) => ({ default: m.TestoVersione })));
const Bozza = lazy(() => import('./pages/Bozza').then((m) => ({ default: m.Bozza })));
const NoteCapitoli = lazy(() => import('./pages/NoteCapitoli').then((m) => ({ default: m.NoteCapitoli })));
const Incarichi = lazy(() => import('./pages/Incarichi').then((m) => ({ default: m.Incarichi })));
const ImpostazioniAssistente = lazy(() => import('./pages/ImpostazioniAssistente').then((m) => ({ default: m.ImpostazioniAssistente })));

export function App() {
  const [session, setSession] = useState<Session | null>(() => loadSession(localStorage));
  const [version, setVersion] = useState<string>('…');

  useEffect(() => {
    getVersion()
      .then((v) => setVersion(v.version))
      .catch(() => setVersion('backend non raggiungibile'));
    const expired = () => setSession(null);
    window.addEventListener(SESSION_EXPIRED_EVENT, expired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, expired);
  }, []);

  const logout = () => {
    clearSession(localStorage);
    setSession(null);
  };

  if (!session) {
    return (
      <Container size={360} py="xl">
        <Title order={1} mb="md">
          AttiPA
        </Title>
        <LoginForm onLogin={setSession} />
        <Text c="dimmed" size="sm" mt="xl">
          Versione {version}
        </Text>
      </Container>
    );
  }

  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout session={session} version={version} onLogout={logout} />}>
          <Route index element={<Home />} />
          <Route path="assistente" element={<Assistant key="chat" mode="chat" />} />
          <Route path="atti" element={<Assistant key="atto" mode="atto" />} />
          <Route path="fonti" element={<Fonti />} />
          <Route path="fonti/:id" element={<FonteDettaglio />} />
          <Route path="norme" element={<Norme />} />
          <Route path="norme/bozze/:id" element={<Bozza />} />
          <Route path="norme/:id" element={<NormaDettaglio />} />
          <Route path="testi/:id" element={<TestoVersione />} />
          <Route path="catalogo-leggi" element={<CatalogoLeggi />} />
          <Route path="note-capitoli" element={<NoteCapitoli />} />
          <Route path="incarichi" element={<Incarichi />} />
          <Route path="ente" element={<Ente />} />
          <Route path="token" element={<McpTokens />} />
          <Route path="impostazioni-assistente" element={<ImpostazioniAssistente />} />
          <Route path="*" element={<Text>Pagina non trovata.</Text>} />
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

function LoginForm({ onLogin }: { onLogin: (s: Session) => void }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const s = sessionFromLogin(await login(username.trim(), password));
      saveSession(localStorage, s);
      onLogin(s);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit}>
      <Stack>
        <Text>Accedi con le credenziali di dominio.</Text>
        <TextInput label="Utente" name="username" autoComplete="username" value={username} onChange={(e) => setUsername(e.currentTarget.value)} required />
        <PasswordInput
          label="Password"
          name="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.currentTarget.value)}
          required
        />
        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
        <Button type="submit" loading={busy}>
          Accedi
        </Button>
      </Stack>
    </form>
  );
}
