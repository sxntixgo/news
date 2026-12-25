import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';

import App from '../../App';

jest.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: ({ children }: { children: unknown }) => children,
  useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }),
}));
jest.mock('../screens/MainScreen', () => {
  const { Text } = jest.requireActual('react-native');
  return { MainScreen: () => <Text>The list</Text> };
});

const store = (SecureStore as unknown as { __store: Map<string, string> }).__store;
const ME = { id: 1, username: 'alex', role: 'user', must_change_password: false, declickbait: true, content_filter_mode: 'remove' };
const reply = (status: number, body: unknown) => ({ ok: status < 400, status, headers: { get: () => 'application/json' }, json: async () => body, text: async () => JSON.stringify(body) });
const server = jest.fn();
const tap = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

beforeEach(() => {
  store.clear();
  server.mockReset();
  globalThis.fetch = server as unknown as typeof fetch;
});

describe('signing in', () => {
  it('offers SSO first, then a password, then a token', async () => {
    await render(<App />);
    expect(await screen.findByRole('header', { name: 'Sign in to Better News' })).toBeOnTheScreen();
    const names = screen.getAllByRole('button').map((b) => b.props.accessibilityLabel);
    expect(names).toEqual(['Sign in with SSO', 'Sign in', 'Use a token instead']);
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
    await fireEvent.changeText(await screen.findByLabelText('Server address'), 'https://news.example');
    await fireEvent.changeText(screen.getByLabelText('Username'), 'alex');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'long enough');
    await tap('Sign in');
    expect(await screen.findByText('The list')).toBeOnTheScreen();
    expect([...store.values()].join()).toContain('bn_test');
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

  it('asks to sign in again when the session has ended', async () => {
    await signedIn();
    server.mockResolvedValue(reply(401, { detail: 'no' }));
    await render(<App />);
    expect(await screen.findByLabelText('Server address')).toHaveProp('value', 'https://news.example');
    await waitFor(() => expect([...store.values()].join()).not.toContain('bn_test'));
  });
});
