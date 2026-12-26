import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import * as SecureStore from 'expo-secure-store';

import { forgetLast, keepLast, readLast } from '../lastList';
import { SessionGate } from '../SessionGate';
import { useSession } from '../session';

jest.mock('react-native-safe-area-context', () => jest.requireActual('react-native-safe-area-context/jest/mock').default);
const App = () => <SessionGate><Text>The list</Text></SessionGate>;

const store = (SecureStore as unknown as { __store: Map<string, string> }).__store;
const ME = { id: 1, username: 'alex', role: 'user', must_change_password: false, declickbait: true, content_filter_mode: 'remove' };
const reply = (status: number, body: unknown) => ({ ok: status < 400, status, headers: { get: () => 'application/json' }, json: async () => body, text: async () => JSON.stringify(body) });
const server = jest.fn();
const tap = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

beforeEach(() => {
  store.clear();
  forgetLast();
  server.mockReset();
  globalThis.fetch = server as unknown as typeof fetch;
});

describe('signing in', () => {
  it('has a section for the server, one for SSO and one for a password, or a token', async () => {
    await render(<App />);
    expect(await screen.findByRole('header', { name: 'Sign in to Better News' })).toBeOnTheScreen();
    const names = screen.getAllByRole('button').map((b) => b.props.accessibilityLabel);
    expect(names).toEqual(['Sign in with SSO', 'Sign in', 'Use a token instead']);
    expect(screen.getAllByRole('header').slice(1).map((h) => h.props.children)).toEqual(['Server', 'Single sign-on', 'Username and password']);
    await tap('Use a token instead');
    expect(screen.getByLabelText('Token')).toHaveProp('secureTextEntry', true);
    await tap('Show token');
    expect(screen.getByLabelText('Token')).toHaveProp('secureTextEntry', false);
  });

  it('says what is missing before it asks the server', async () => {
    await render(<App />);
    await screen.findByLabelText('Server address');
    await tap('Sign in');
    expect(screen.getByText('Fill in the server address, your username and your password.')).toBeOnTheScreen();
    expect(server).not.toHaveBeenCalled();
  });

  it('opens the list with a password, and keeps the token', async () => {
    server.mockImplementation(async (url: string) => (String(url).endsWith('/me') ? reply(200, ME) : reply(200, { token: 'bn_test', user: ME })));
    await render(<App />);
    await fireEvent.changeText(await screen.findByLabelText('Server address'), 'news.example');
    await fireEvent.changeText(screen.getByLabelText('Username'), 'alex');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'long enough');
    await tap('Sign in');
    expect(await screen.findByText('The list')).toBeOnTheScreen();
    expect([...store.values()].sort()).toEqual(['bn_test', 'https://news.example']);
  });
});

describe('coming back', () => {
  const signedIn = async () => {
    const { saveCredentials } = jest.requireActual<typeof import('../credentials')>('../credentials');
    await saveCredentials({ baseUrl: 'https://news.example', token: 'bn_test' });
  };

  it('stays signed in while the server does not answer, and tries again', async () => {
    await signedIn();
    server.mockRejectedValueOnce(new TypeError('Network request failed'));
    await render(<App />);
    expect(await screen.findByText("Can't reach your server")).toBeOnTheScreen();
    server.mockResolvedValue(reply(200, ME));
    await tap('Try again');
    expect(await screen.findByText('The list')).toBeOnTheScreen();
  });

  it('opens with the articles it kept while the server does not answer', async () => {
    await signedIn();
    await keepLast({ me: ME as never, articles: [{ id: 1 }] as never, at: 1 });
    server.mockRejectedValue(new TypeError('Network request failed'));
    await render(<App />);
    expect(await screen.findByText('The list')).toBeOnTheScreen();
  });

  it('forgets the articles with the session', async () => {
    await signedIn();
    await keepLast({ me: ME as never, articles: [{ id: 1 }] as never, at: 1 });
    server.mockResolvedValue(reply(401, { detail: 'no' }));
    await render(<App />);
    await screen.findByLabelText('Server address');
    expect(readLast()).toBeNull();
  });

  it('asks to sign in again when the session has ended', async () => {
    await signedIn();
    server.mockResolvedValue(reply(401, { detail: 'no' }));
    await render(<App />);
    expect(await screen.findByLabelText('Server address')).toHaveProp('value', 'https://news.example');
    await waitFor(() => expect([...store.values()].join()).not.toContain('bn_test'));
  });

  it('remembers the server, but not the session, after signing out', async () => {
    await signedIn();
    server.mockResolvedValue(reply(200, ME));
    const Leave = () => { const { signOut } = useSession(); return <Text onPress={signOut}>Leave</Text>; };
    const first = await render(<SessionGate><Leave /></SessionGate>);
    await fireEvent.press(await screen.findByText('Leave'));
    await screen.findByLabelText('Server address');
    await first.unmount();
    await render(<App />);
    expect(await screen.findByLabelText('Server address')).toHaveProp('value', 'https://news.example');
    expect([...store.values()].join()).not.toContain('bn_test');
  });

  it('goes to another server without telling it the old token', async () => {
    await signedIn();
    server.mockResolvedValue(reply(200, ME));
    const Move = () => { const { changeServer } = useSession(); return <Text onPress={() => changeServer('https://other.example')}>Move</Text>; };
    await render(<SessionGate><Move /></SessionGate>);
    await fireEvent.press(await screen.findByText('Move'));
    expect(await screen.findByLabelText('Server address')).toHaveProp('value', 'https://other.example');
    await waitFor(() => expect([...store.values()]).toEqual(['https://other.example']));
    expect(server.mock.calls.every(([url]) => String(url).startsWith('https://news.example/'))).toBe(true);
  });
});
