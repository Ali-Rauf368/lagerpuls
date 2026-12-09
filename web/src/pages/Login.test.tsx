import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AuthProvider, useAuth } from '../lib/auth';
import { Login } from './Login';

function Who() { const { user } = useAuth(); return <div>{user ? `hello ${user.displayName} (${user.role})` : 'anonymous'}</div>; }
const fakeJwt = (p: object) => `x.${btoa(JSON.stringify(p))}.y`;

beforeEach(() => sessionStorage.clear());

it('shows the server error for a wrong password', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Invalid username or password' }), { status: 401 })));
  render(<AuthProvider><Login /></AuthProvider>);
  await userEvent.type(screen.getByLabelText(/Benutzername/), 'operator');
  await userEvent.type(screen.getByLabelText(/Passwort/), 'wrong');
  await userEvent.click(screen.getByRole('button', { name: 'Anmelden' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Invalid username or password');
});

it('stores the session and exposes the user and role', async () => {
  const token = fakeJwt({ sub: '3', username: 'operator', name: 'Olga Operator', role: 'operator', exp: Date.now() / 1000 + 3600 });
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ token }), { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  render(<AuthProvider><Login /><Who /></AuthProvider>);
  await userEvent.type(screen.getByLabelText(/Benutzername/), 'operator');
  await userEvent.type(screen.getByLabelText(/Passwort/), 'lagerpuls-demo');
  await userEvent.click(screen.getByRole('button', { name: 'Anmelden' }));
  expect(await screen.findByText('hello Olga Operator (operator)')).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledWith('/api/auth/login', expect.objectContaining({ method: 'POST', body: JSON.stringify({ username: 'operator', password: 'lagerpuls-demo' }) }));
  expect(sessionStorage.getItem('lagerpuls.token')).toBe(token);
});

it('ignores expired tokens', () => {
  sessionStorage.setItem('lagerpuls.token', fakeJwt({ sub: '1', role: 'admin', exp: Date.now() / 1000 - 10 }));
  render(<AuthProvider><Who /></AuthProvider>);
  expect(screen.getByText('anonymous')).toBeInTheDocument();
});
