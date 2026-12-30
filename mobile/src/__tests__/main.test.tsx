import { act, fireEvent, waitFor } from '@testing-library/react-native';
import { Stack } from 'expo-router';
import { renderRouter, screen, within } from 'expo-router/testing-library';
import { TAB_BAR } from '../ds/theme';
import { ActionSheetIOS, Alert, AppState, FlatList, StyleSheet } from 'react-native';
import * as Reanimated from 'react-native-reanimated';

import type { Account, AccountList, Article, ArticleDetail, BetterNewsClient, FeedList, Me } from '@shared/api';

import { ApiError } from '@shared/api';
import * as ImagePicker from 'expo-image-picker';

jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: jest.fn(),
  UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' },
}));
const library = ImagePicker.launchImageLibraryAsync as jest.Mock;
const shot = (n: number, over: Record<string, unknown> = {}) => ({ uri: `file:///tmp/shot${n}.jpg`, mimeType: 'image/jpeg', fileSize: 200_000, width: 10, height: 10, ...over });
import { theme } from '../daylight/theme.native';
import { getPreferences, setPreference } from '../preferences';
import { SessionProvider } from '../session';
import { Shell } from '../shell/Shell';

jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context/jest/mock').default,
  useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }),
}));

/** The system's tab bar, as buttons. Only the open tab is drawn, as on a phone. */
jest.mock('expo-router/native-tabs', () => {
  const { Children, createElement } = jest.requireActual('react');
  const { Pressable, View } = jest.requireActual('react-native');
  const { Slot, router: to } = jest.requireActual('expo-router');
  const Label = () => null;
  const Trigger = ({ name, children }: { name: string; children: React.ReactNode }) => {
    const label = Children.toArray(children).find((c: { type: unknown }) => c.type === Label).props.children;
    return createElement(Pressable, { accessibilityRole: 'button', accessibilityLabel: label, onPress: () => to.navigate(name === 'index' ? '/' : `/${name}`) });
  };
  const NativeTabs = ({ children }: { children: React.ReactNode }) => createElement(View, { style: { flex: 1 } }, createElement(Slot), createElement(View, { testID: 'tab-bar' }, children));
  return { NativeTabs: Object.assign(NativeTabs, { Trigger: Object.assign(Trigger, { Icon: () => null, Label }) }) };
});

let mockSize = { width: 402, height: 874, scale: 3, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockSize }));

const light = theme('news', 'light').colors;
const state = { read: false, saved: false, dismissed: false, opinion: null };
const article = (id: number, title: string, rest: Partial<Article> = {}): Article => ({
  id, url: `https://example.com/${id}`, title, original_title: null, summary: `Summary of ${title}`, score: 0.93, score_reason: null, hidden: false,
  topics: ['cities', 'parks'], kind: null, feed_id: 1, thumbnail_url: null, reading_time: '3', published_at: null, duplicate_count: 0, state, ...rest,
} as Article);
const ARTICLES = [article(1, 'A new park'), article(2, 'An old bridge', { feed_id: 2, score: null })];
const FEEDS: FeedList = {
  feeds: [
    { id: 1, title: 'Tech Daily', unread: 16, hidden: 2, saved: 0, paused: false, tags: [], folder_id: 5 },
    { id: 2, title: 'Morning Post', unread: 3, hidden: 0, saved: 0, paused: false, tags: [], folder_id: null },
  ],
  folders: [{ id: 5, name: 'Tech' }], unread: 19, saved: 1, hidden: 2,
};
const ADMIN: Me = { id: 1, username: 'alex', role: 'admin', must_change_password: false, can_change_password: true, declickbait: true, content_filter_mode: 'remove' };

function fakeClient(over: Record<string, unknown> = {}) {
  const base = {
    feedbackEnabled: jest.fn(async () => false),
    sendFeedback: jest.fn(async () => ({ ok: true })),
    articles: jest.fn(async () => ({ articles: ARTICLES, next_offset: null, diagnosis: null })),
    search: jest.fn(async () => ({ articles: [] })),
    feeds: jest.fn(async () => FEEDS),
    article: jest.fn(async (id: number): Promise<ArticleDetail> => ({
      ...ARTICLES.find((a) => a.id === id)!, state: { ...state, read: true }, description: '', aside_count: 1,
      blocks: [
        { aside: null, label: null, blocks: [{ type: 'p', text: 'The council voted.' }] },
        { aside: 'promo', label: 'Related links', blocks: [{ type: 'p', text: 'Buy a mug.' }] },
      ],
    })),
    save: jest.fn(async (id: number) => ({ ...ARTICLES.find((a) => a.id === id)!, state: { ...state, saved: true } })),
    vote: jest.fn(async (id: number, v: number) => ({ ...ARTICLES.find((a) => a.id === id)!, state: { ...state, opinion: v > 0 ? 'liked' : 'disliked' } })),
    dismiss: jest.fn(async (id: number) => ({ ...ARTICLES.find((a) => a.id === id)!, state: { ...state, dismissed: true, read: true } })),
    dismissAll: jest.fn(async () => ({ dismissed: 2 })),
    ...over,
  };
  return base as typeof base & BetterNewsClient;
}

async function open({ client = fakeClient(), me = ADMIN, size = [402, 874] as [number, number], at = '/' } = {}) {
  mockSize = { ...mockSize, width: size[0], height: size[1] };
  const signOut = jest.fn();
  const changeServer = jest.fn();
  /** The app's own pages, inside a session that is already there. */
  const Layout = () => (
    <SessionProvider value={{ client, me, baseUrl: 'https://news.example', signOut, changeServer }}>
      <Shell><Stack screenOptions={{ headerShown: false }} /></Shell>
    </SessionProvider>
  );
  await renderRouter({ appDir: 'app', overrides: { _layout: Layout } }, { initialUrl: at });
  return { client, signOut, changeServer };
}
const tap = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));
const answer = (alert: jest.SpyInstance, text: string) => act(async () => alert.mock.calls.at(-1)[2].find((b: { text: string }) => b.text === text).onPress());

beforeEach(() => { jest.restoreAllMocks(); setPreference('theme', 'system'); setPreference('tags', 'off'); setPreference('score', 'on'); setPreference('textSize', 'normal'); setPreference('density', 'comfortable'); setPreference('photos', 'on'); });

describe('the list on a phone', () => {
  it('names the list and its count, and says what the score is', async () => {
    await open();
    expect(await screen.findByText('A new park')).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: /All feeds\s+19/ })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'A new park, 93 match, Tech Daily' })).toBeOnTheScreen();
    expect(screen.queryByTestId('sidebar')).toBeNull();
  });

  it('saves and votes with icons that say when they are on', async () => {
    const { client } = await open();
    await screen.findByText('A new park');
    await fireEvent.press(screen.getAllByRole('button', { name: 'Save' })[0]!);
    expect(client.save).toHaveBeenCalledWith(1);
    expect(await screen.findByRole('button', { name: 'Saved' })).toBeSelected();
    await fireEvent.press(screen.getAllByRole('button', { name: 'Dislike' })[1]!);
    expect(client.vote).toHaveBeenCalledWith(2, -1);
  });

  it('puts a vote back and says so when it fails', async () => {
    await open({ client: fakeClient({ vote: jest.fn(async () => { throw new Error('No luck'); }) }) });
    await screen.findByText('A new park');
    await fireEvent.press(screen.getAllByRole('button', { name: 'Like' })[0]!);
    expect(await screen.findByText('No luck')).toBeOnTheScreen();
    expect(screen.getAllByRole('button', { name: 'Like' })[0]).not.toBeSelected();
  });

  it('can take a story off the list without a swipe', async () => {
    const { client } = await open();
    await fireEvent(await screen.findByRole('button', { name: /A new park/ }), 'accessibilityAction', { nativeEvent: { actionName: 'dismiss' } });
    expect(client.dismiss).toHaveBeenCalledWith(1);
  });

  it('marks the open list read', async () => {
    const { client } = await open();
    await screen.findByText('A new park');
    await tap('Mark all read');
    expect(client.dismissAll).toHaveBeenCalledWith({});
    expect(await screen.findByText('Marked 2 articles read.')).toBeOnTheScreen();
  });

  it('shows what went wrong and tries again', async () => {
    const articles = jest.fn().mockRejectedValueOnce(new Error('Server is down')).mockResolvedValue({ articles: ARTICLES, next_offset: null, diagnosis: null });
    await open({ client: fakeClient({ articles }) });
    expect(await screen.findByText('Server is down')).toBeOnTheScreen();
    await tap('Try again');
    expect(await screen.findByText('A new park')).toBeOnTheScreen();
  });

  it('shows the last articles while the server does not answer', async () => {
    const down = Object.assign(new Error('no route'), { name: 'NetworkError' });
    const articles = jest.fn().mockResolvedValueOnce({ articles: ARTICLES, next_offset: null, diagnosis: null }).mockRejectedValueOnce(down)
      .mockResolvedValue({ articles: [article(9, 'Fresh story')], next_offset: null, diagnosis: null });
    const { client } = await open({ client: fakeClient({ articles }) });
    await screen.findByText('A new park');
    await screen.unmount();
    await open({ client });
    expect(await screen.findByText("Can't reach your server")).toBeOnTheScreen();
    expect(screen.getByText('A new park')).toBeOnTheScreen();
    await tap('Try again');
    expect(await screen.findByText('Fresh story')).toBeOnTheScreen();
    expect(screen.queryByText("Can't reach your server")).toBeNull();
  });

  it('leaves out the match score when Settings says so', async () => {
    setPreference('score', 'off');
    await open();
    await screen.findByText('A new park');
    expect(screen.queryByText('93 match')).toBeNull();
    expect(screen.getByRole('button', { name: 'A new park, Tech Daily' })).toBeOnTheScreen();
  });


  it('shows only a topic, and everything again', async () => {
    setPreference('tags', 'on');
    const { client } = await open();
    await fireEvent.press((await screen.findAllByRole('button', { name: 'Show only cities' }))[0]!);
    await waitFor(() => expect(client.articles).toHaveBeenLastCalledWith(expect.objectContaining({ topic: 'cities' })));
    await tap('Stop showing only cities');
    await waitFor(() => expect(client.articles).toHaveBeenLastCalledWith(expect.not.objectContaining({ topic: 'cities' })));
  });

  it('searches above the list, after a pause, and closes', async () => {
    const { client } = await open();
    await screen.findByText('A new park');
    await tap('Search');
    expect(screen.getByText('A new park')).toBeOnTheScreen(); // until something is typed
    await fireEvent.changeText(screen.getByLabelText('Search articles'), 'zebra');
    expect(await screen.findByText('Nothing found')).toBeOnTheScreen();
    expect(client.search).toHaveBeenCalledTimes(1);
    await tap('Close search');
    expect(await screen.findByText('A new park')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Search articles')).toBeNull();
  });

  it('ends the search when another list is picked', async () => {
    await open();
    await screen.findByText('A new park');
    await tap('Search');
    await tap('Feeds');
    await tap('Saved, 1 saved');
    expect(await screen.findByRole('header', { name: /Saved/ })).toBeOnTheScreen();
    expect(screen.queryByLabelText('Search articles')).toBeNull();
  });

  it('shows the list picked last when an earlier one answers late', async () => {
    let late!: (v: unknown) => void;
    const articles = jest.fn()
      .mockImplementationOnce(() => new Promise((r) => { late = r; }))
      .mockResolvedValue({ articles: [article(9, 'Saved story')], next_offset: null, diagnosis: null });
    await open({ client: fakeClient({ articles }) });
    await tap('Feeds');
    await tap('Saved, 1 saved');
    expect(await screen.findByText('Saved story')).toBeOnTheScreen();
    await act(async () => late({ articles: ARTICLES, next_offset: null, diagnosis: null }));
    expect(screen.queryByText('A new park')).toBeNull();
  });
});

describe('the article', () => {
  it('opens, folds the padding, and comes back read', async () => {
    await open();
    await fireEvent.press(await screen.findByText('A new park'));
    expect(await screen.findByText('The council voted.')).toBeOnTheScreen();
    expect(screen.queryByText('Buy a mug.')).toBeNull();
    await tap('Related links');
    expect(screen.getByText('Buy a mug.')).toBeOnTheScreen();
    await tap('Close article');
    expect(screen.queryByText('The council voted.')).toBeNull();
    expect(screen.getByText('A new park')).toHaveStyle({ color: light.textMuted });
  });

  it('can be tried again', async () => {
    const load = jest.fn().mockRejectedValue(new Error('Too slow'));
    await open({ client: fakeClient({ article: load }) });
    await fireEvent.press(await screen.findByText('A new park'));
    expect(await screen.findByText('Could not load this article.')).toBeOnTheScreen();
    await tap('Try again');
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });
});

describe('getting around on a phone', () => {
  it('goes to a feed from the feeds', async () => {
    const { client } = await open();
    await tap('Feeds');
    await tap('Close Tech');
    expect(screen.queryByRole('button', { name: 'Tech Daily, 16 unread' })).toBeNull();
    await tap('Open Tech');
    await tap('Tech Daily, 16 unread');
    await waitFor(() => expect(client.articles).toHaveBeenLastCalledWith(expect.objectContaining({ feed: 1 })));
    expect(screen.getByRole('header', { name: /Tech Daily\s+16/ })).toBeOnTheScreen();
  });

  it('shows what was marked read in Read, where there is nothing left to mark', async () => {
    const { client } = await open();
    await screen.findByText('A new park');
    await tap('Feeds');
    await tap('Read');
    await waitFor(() => expect(client.articles).toHaveBeenLastCalledWith(expect.objectContaining({ dismissed: true })));
    expect(screen.getByRole('header', { name: 'Read' })).toBeOnTheScreen();
    expect(await screen.findByText('A new park')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Mark all read' })).toBeDisabled();
  });

  it('lets the end of Feeds, with Read, scroll clear of the tab bar', async () => {
    await open();
    await tap('Feeds');
    const read = await screen.findByRole('button', { name: /^Read/ });
    type Node = { props: { contentContainerStyle?: unknown }; parent: Node | null };
    let page = read.parent as unknown as Node | null;
    while (page && !page.props.contentContainerStyle) page = page.parent;
    const pad = StyleSheet.flatten(page!.props.contentContainerStyle as never) as { paddingBottom: number };
    expect(pad.paddingBottom).toBeGreaterThanOrEqual(TAB_BAR + 16);
  });

  it('folds everything under All feeds, and opens the feeds under Hidden and Read', async () => {
    await open();
    await tap('Feeds');
    expect(await screen.findByRole('button', { name: 'Tech Daily, 16 unread' })).toBeOnTheScreen();
    await tap('Close All feeds');
    expect(screen.queryByRole('button', { name: 'Tech Daily, 16 unread' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Close Tech' })).toBeNull();
    await tap('Open All feeds');
    expect(screen.getByRole('button', { name: 'Tech Daily, 16 unread' })).toBeOnTheScreen();

    expect(screen.queryByRole('button', { name: 'Tech Daily, 2 hidden' })).toBeNull();
    await tap('Open Hidden');
    expect(screen.getByRole('button', { name: 'Tech Daily, 2 hidden' })).toBeOnTheScreen();
    await tap('Close Hidden');
    expect(screen.queryByRole('button', { name: 'Tech Daily, 2 hidden' })).toBeNull();
    // Choosing Read in an earlier test opened it, and the phone remembers.
    if (screen.queryByRole('button', { name: 'Close Read' })) await tap('Close Read');
    const unread = screen.getAllByRole('button', { name: /^Tech Daily/ }).length;
    await tap('Open Read');
    expect(screen.getAllByRole('button', { name: /^Tech Daily/ }).length).toBe(unread + 1);
  });

  it('opens the feeds from the title of the list too', async () => {
    await open();
    await screen.findByText('A new park');
    await tap(/^All feeds, 19$/);
    expect(await screen.findByRole('button', { name: 'Tech Daily, 16 unread' })).toBeOnTheScreen();
  });

  it('puts the feed and the buttons beside the photo when compact with smaller text', async () => {
    const client = fakeClient({ articles: jest.fn(async () => ({ articles: [article(1, 'A new park', { thumbnail_url: 'https://example.com/1.jpg' })], next_offset: null, diagnosis: null })) });
    setPreference('density', 'compact');
    setPreference('textSize', 'small');
    await open({ client });
    await screen.findByText('A new park');
    expect(screen.getByTestId('row-tight')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'A new park, 93 match, Tech Daily' })).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('row-photo', { includeHiddenElements: true }));
    await waitFor(() => expect(client.article).toHaveBeenCalledWith(1));
  });

  it('keeps the feed and the buttons under the photo at Normal text', async () => {
    const client = fakeClient({ articles: jest.fn(async () => ({ articles: [article(1, 'A new park', { thumbnail_url: 'https://example.com/1.jpg' })], next_offset: null, diagnosis: null })) });
    setPreference('density', 'compact');
    await open({ client });
    await screen.findByText('A new park');
    expect(screen.queryByTestId('row-tight')).toBeNull();
  });

  it('goes on with the read articles, ten at a time, after the unread ones', async () => {
    const read = { ...state, read: true, dismissed: true };
    const articles = jest.fn(async (q: Record<string, unknown>) => {
      if (!q.dismissed) return { articles: ARTICLES, next_offset: null, diagnosis: null };
      return q.offset === 0
        ? { articles: [article(7, 'Read before', { state: read })], next_offset: 10, diagnosis: null }
        : { articles: [article(8, 'Read long ago', { state: read })], next_offset: null, diagnosis: null };
    });
    const client = fakeClient({ articles });
    await open({ client });
    await screen.findByText('A new park');
    await tap('Show read articles');
    expect(await screen.findByText('Read before')).toBeOnTheScreen();
    expect(articles).toHaveBeenLastCalledWith(expect.objectContaining({ dismissed: true, offset: 0, limit: 10 }));
    await act(async () => { screen.getByTestId('article-list').props.onEndReached(); });
    expect(await screen.findByText('Read long ago')).toBeOnTheScreen();
    expect(screen.getByText('That is everything.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Show read articles' })).toBeNull();
  });

  it('offers the read articles of the folder when nothing is left to read there', async () => {
    const articles = jest.fn(async (q: Record<string, unknown>) => ({ articles: q.dismissed ? [article(7, 'Read before', { state: { ...state, read: true } })] : [], next_offset: null, diagnosis: null }));
    await open({ client: fakeClient({ articles }) });
    await tap(/^All feeds, 19$/);
    await fireEvent.press(await screen.findByRole('button', { name: /^Tech, / }));
    expect(await screen.findByText('Nothing to read')).toBeOnTheScreen();
    await tap('Show read articles');
    expect(await screen.findByText('Read before')).toBeOnTheScreen();
    expect(articles).toHaveBeenLastCalledWith(expect.objectContaining({ dismissed: true, folder: 5, limit: 10 }));
  });

  it('sizes the list titles by Text size', async () => {
    setPreference('textSize', 'large');
    await open();
    const title = await screen.findByText('A new park');
    expect(StyleSheet.flatten(title.props.style).fontSize).toBe(20); // 17 at Normal
  });

  it('has Text size with the other view settings', async () => {
    await open();
    await tap('Settings');
    await tap(/^View/);
    await fireEvent.press(screen.getByRole('radio', { name: 'Smaller' }));
    expect(getPreferences().textSize).toBe('small');
  });

  it('has the match score switch with the other view settings', async () => {
    await open();
    await tap('Settings');
    await tap(/^View/);
    fireEvent(screen.getByLabelText('Match score'), 'valueChange', false);
    expect(getPreferences().score).toBe('off');
  });

  it('has settings as a list of pages, without the admin ones for a reader', async () => {
    const { signOut } = await open({ me: { ...ADMIN, role: 'user' } });
    expect(screen.queryByRole('button', { name: 'Get new articles' })).toBeNull();
    await tap('Settings');
    expect(screen.queryByRole('button', { name: 'Your stats' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Users' })).toBeNull();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.getByRole('header', { name: 'You' })).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'App settings' })).toBeOnTheScreen();
    expect(screen.queryByRole('header', { name: 'Admin settings' })).toBeNull();
    await tap('View');
    await fireEvent.press(screen.getByRole('radio', { name: 'Dark' }));
    expect(screen.getByText('Photo side')).toHaveStyle({ color: theme('news', 'dark').colors.text });
    await tap('Back to Settings');
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await tap('Sign out');
    expect(signOut).not.toHaveBeenCalled();
    await answer(alert, 'Sign out');
    expect(signOut).toHaveBeenCalled();
  });

  it('lets an admin accept, turn off and close registration, but not touch their own account', async () => {
    const person = (id: string, login: string, over: Partial<Account> = {}): Account => ({ id, login, role: 'user', status: 'active', sso: false, created_at: '2026-12-20T10:00:00Z', ...over });
    let list: AccountList = { me: '1', open: true, sso: false, waiting: 1, accounts: [person('1', 'alex', { role: 'admin' }), person('2', 'maria'), person('3', 'new', { status: 'waiting' })] };
    const client = fakeClient({
      accounts: jest.fn(async () => list),
      changeAccount: jest.fn(async (id: string, what: Partial<Account>) => { list = { ...list, accounts: list.accounts.map((a) => (a.id === id ? { ...a, ...what } : a)) }; }),
      setRegistration: jest.fn(async (open: boolean) => { list = { ...list, open }; }),
    });
    await open({ client, at: '/settings/users' });
    expect(await screen.findByText('Waiting for you')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'alex, more' })).toBeNull();
    await tap('Accept new');
    expect(await screen.findByText('new can sign in now.')).toBeOnTheScreen();
    await waitFor(() => expect(screen.queryByText('Waiting for you')).toBeNull());

    const sheet = jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation((options, done) => done(options.options.indexOf('Turn off')));
    await tap('maria, more');
    expect(sheet).toHaveBeenCalled();
    expect(await screen.findByText('Turned off')).toBeOnTheScreen();
    await fireEvent(screen.getByRole('switch', { name: 'People can create an account' }), 'valueChange', false);
    await waitFor(() => expect((client as unknown as { setRegistration: jest.Mock }).setRegistration).toHaveBeenCalledWith(false));
  });

  it('shows an admin the activity: by day, in plain words, by kind and person, and older pages', async () => {
    const now = new Date().toISOString();
    const old = new Date(Date.now() - 3 * 86400e3).toISOString();
    const page1 = [
      { time: now, type: 'signin.ok', user_id: '1', user_name: 'alex', method: 'bearer', ip: '192.0.2.4', user_agent: 'BetterNews/1 CFNetwork Darwin iPhone' },
      { time: now, type: 'signin.failed', login: 'mallory', method: 'password', reason: 'bad_password' },
      { time: now, type: 'activity', user_id: '9', action: 'http.delete', route: 'DELETE /api/v1/feeds/{id}', status: 204 },
    ];
    const activity = jest.fn(async (q: { offset?: number; types?: string[]; user?: string }) => {
      if (q.offset) return { events: [{ time: old, type: 'signout', user_id: '1', user_name: 'alex' }], more: false, until: now };
      if (q.types?.length || q.user) return { events: [], more: false, until: now };
      return { events: page1, more: true, until: now };
    });
    const client = fakeClient({
      activity,
      accounts: jest.fn(async () => ({ me: '1', open: true, sso: false, waiting: 0, accounts: [{ id: '1', login: 'alex', role: 'admin', status: 'active', sso: false, created_at: now }] })),
    });
    await open({ client, at: '/settings/activity' });
    expect(await screen.findByText('Today')).toBeOnTheScreen();
    expect(screen.getByText('Signed in on the phone')).toBeOnTheScreen();
    expect(screen.getByText('Sign-in failed')).toBeOnTheScreen();
    expect(screen.getByText('mallory · bad password')).toBeOnTheScreen();
    expect(screen.getByText('Deleted feeds/{id}')).toBeOnTheScreen();
    expect(screen.getByText('A deleted account')).toBeOnTheScreen();
    expect(screen.getByText('Failed')).toBeOnTheScreen();

    activity.mockRejectedValueOnce(new Error('no answer'));
    await tap('Show older');
    expect(await screen.findByText('no answer')).toBeOnTheScreen();
    await tap('Show older');
    expect(await screen.findByText('Signed out')).toBeOnTheScreen();
    expect(screen.queryByText('no answer')).toBeNull();
    expect(activity).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 3, until: now }));
    expect(screen.queryByRole('button', { name: 'Show older' })).toBeNull();

    const sheet = jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation((options, done) => done(options.options.indexOf('Failed sign-ins')));
    await tap('What to show: Everything');
    expect(sheet).toHaveBeenCalled();
    expect(await screen.findByText('Nothing matches.')).toBeOnTheScreen();
    expect(activity).toHaveBeenLastCalledWith(expect.objectContaining({ types: ['signin.failed'], offset: 0 }));
    sheet.mockImplementation((options, done) => done(options.options.indexOf('alex')));
    await tap('Whose activity: Everyone');
    await waitFor(() => expect(activity).toHaveBeenLastCalledWith(expect.objectContaining({ user: '1' })));

    activity.mockRejectedValueOnce(new Error('offline'));
    sheet.mockImplementation((options, done) => done(options.options.indexOf('Everything')));
    await tap('What to show: Failed sign-ins');
    expect(await screen.findByText('offline')).toBeOnTheScreen();
    await tap('Try again');
    expect(await screen.findByText('Nothing matches.')).toBeOnTheScreen(); // still alex's alone
    expect(activity).toHaveBeenLastCalledWith(expect.objectContaining({ types: [], user: '1' }));
    sheet.mockRestore();
  });

  it('offers the password form only after signing in with a password', async () => {
    await open();
    await tap('Settings');
    await tap('Profile');
    expect(await screen.findByRole('button', { name: 'Change password' })).toBeOnTheScreen();
    expect(screen.getByLabelText('Repeat the new password')).toBeOnTheScreen();

    await open({ me: { ...ADMIN, can_change_password: false } });
    await tap('Settings');
    await tap('Profile');
    expect(await screen.findByText('Devices')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Change password' })).toBeNull();
  });

  it('has the stats in the settings', async () => {
    const insights = {
      histogram: [{ lo: 0, hi: 0.5, n: 4 }, { lo: 0.5, hi: 1, n: 6 }], threshold: 0.5, threshold_default: 0.35, threshold_previous: null, llm_error: null, suggestion: null,
      agreement: { rate: 80, votes: 5, likes: 3, likes_ok: 2, dislikes: 2, dislikes_ok: 2 }, per_feed: [], per_topic: [], runs: [],
      pipeline: { ready: 1, unscored: 2, unsummarized: 3, hidden: 4, total: 10 },
    };
    await open({ client: fakeClient({ insights: jest.fn(async () => insights) }) });
    await tap('Settings');
    await tap('Your stats');
    expect(screen).toHavePathname('/settings/stats');
    expect(await screen.findByText('80%')).toBeOnTheScreen();
    await tap('Back to Settings');
    expect(screen).toHavePathname('/settings');
  });

  it('keeps the server of the app apart from the LLM server', async () => {
    await open();
    await tap('Settings');
    expect(screen.getByRole('button', { name: 'LLM server' })).toBeOnTheScreen();
    await tap('Server');
    expect(screen.getByLabelText('Server address')).toHaveProp('value', 'https://news.example');
    expect(screen.getByRole('button', { name: 'Use this server' })).toBeDisabled();
  });

  it('changes the server only when the new one answers, and asks first', async () => {
    const before = globalThis.fetch;
    const server = jest.fn().mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValue({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ enabled: false }), text: async () => '{"enabled":false}' });
    globalThis.fetch = server as unknown as typeof fetch;
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { changeServer } = await open({ me: { ...ADMIN, role: 'user' }, at: '/settings/server' });
    await fireEvent.changeText(screen.getByLabelText('Server address'), 'other.example/');
    await tap('Use this server');
    await waitFor(() => expect(server).toHaveBeenCalledTimes(1));
    expect(alert).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Use this server' })).toBeEnabled());
    await tap('Use this server');
    await waitFor(() => expect(alert).toHaveBeenCalled());
    expect(String(server.mock.calls[1][0])).toContain('https://other.example/api/v1/');
    expect(changeServer).not.toHaveBeenCalled();
    await answer(alert, 'Use this server');
    expect(changeServer).toHaveBeenCalledWith('https://other.example');
    globalThis.fetch = before;
  });
});

it('drops a sign-in link it did not ask for', async () => {
  await open({ at: '/auth?code=stolen' });
  expect(screen).toHavePathname('/');
  expect(await screen.findByText('A new park')).toBeOnTheScreen();
});

it('has the feeds first in the bar, and only what acts on articles above the list', async () => {
  await open();
  await screen.findByText('A new park');
  expect(within(screen.getByTestId('tab-bar')).getAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual(['Feeds', 'Articles', 'Settings']);
  for (const name of ['Search', 'Get new articles', 'Mark all read']) expect(screen.getByRole('button', { name })).toBeOnTheScreen();
  expect(screen.queryByRole('button', { name: 'View settings' })).toBeNull();
});

it('goes from View back to Settings, which is a tab of its own', async () => {
  await open({ at: '/settings/view' });
  await tap('Back to Settings');
  expect(screen).toHavePathname('/settings');
  expect(screen.queryByRole('button', { name: /^Back to/ })).toBeNull();
});

describe('swipes', () => {
  it('right likes a story and left takes it off the list', async () => {
    const { client } = await open();
    await screen.findByText('A new park');
    await fireEvent(screen.getAllByTestId('swipe-row')[1]!, 'swipe', 'right');
    expect(client.vote).toHaveBeenCalledWith(2, 1);
    await fireEvent(screen.getAllByTestId('swipe-row')[0]!, 'swipe', 'left');
    expect(client.dismiss).toHaveBeenCalledWith(1);
  });

  /** The list, and the first article open. */
  async function reading(over?: Parameters<typeof open>[0]) {
    const opened = await open(over);
    await fireEvent.press(await screen.findByText('A new park'));
    await screen.findByText('The council voted.');
    return opened;
  }
  const drag = (by: number) => fireEvent(screen.getByTestId('gesture'), 'release', by);
  const title = () => screen.getAllByRole('header').at(-1);

  it('left goes to the next article and right back to the one before', async () => {
    const { client } = await reading();
    await drag(-40); // too short
    expect(client.article).toHaveBeenCalledTimes(1);
    await drag(-200);
    expect(screen).toHavePathname('/article/2');
    await waitFor(() => expect(client.article).toHaveBeenLastCalledWith(2));
    expect(title()).toHaveTextContent('An old bridge');
    await drag(-200); // the last one
    expect(screen).toHavePathname('/article/2');
    await drag(200);
    expect(screen).toHavePathname('/article/1');
    await tap('Close article');
    expect(screen).toHavePathname('/');
  });

  it('has a button and VoiceOver actions that do the same', async () => {
    await reading();
    await tap('Next article');
    expect(screen).toHavePathname('/article/2');
    await screen.findByText('The council voted.');
    expect(screen.queryByRole('button', { name: 'Next article' })).toBeNull();
    await fireEvent(title()!, 'accessibilityAction', { nativeEvent: { actionName: 'previous' } });
    expect(screen).toHavePathname('/article/1');
  });

  it('go through the articles that were found', async () => {
    const found = [article(7, 'Zebra one'), article(8, 'Zebra two')];
    const client = fakeClient({ search: jest.fn(async () => ({ articles: found })), article: jest.fn(async (id: number) => ({ ...found.find((a) => a.id === id)!, description: 'Stripes.', blocks: [], aside_count: 0 })) });
    await open({ client });
    await screen.findByText('A new park');
    await tap('Search');
    await fireEvent.changeText(screen.getByLabelText('Search articles'), 'zebra');
    await fireEvent.press(await screen.findByText('Zebra one'));
    await drag(-200);
    expect(screen).toHavePathname('/article/8');
  });

  it('load the next page of the list near its end', async () => {
    const articles = jest.fn(async (q: { offset?: number }) => (q.offset ? { articles: [article(9, 'Page two')], next_offset: null, diagnosis: null } : { articles: ARTICLES, next_offset: 30, diagnosis: null }));
    const { client } = await reading({ client: fakeClient({ articles }) });
    await waitFor(() => expect(client.articles).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 30 })));
  });

  it('go once while the article leaves', async () => {
    await reading();
    jest.spyOn(Reanimated, 'withTiming').mockReturnValue(0); // never arrives
    await drag(-200);
    await drag(-200);
    expect(screen).toHavePathname('/article/1');
  });

  it('change the article beside the list on an iPad', async () => {
    const { client } = await reading({ size: [1180, 820] });
    expect(screen.getByRole('button', { name: 'Previous article' })).toBeDisabled();
    await tap('Next article');
    await waitFor(() => expect(client.article).toHaveBeenLastCalledWith(2));
    expect(screen.getByRole('button', { name: 'Next article' })).toBeDisabled();
    await drag(200);
    await waitFor(() => expect(client.article).toHaveBeenLastCalledWith(1));
    expect(screen).toHavePathname('/');
  });
});

describe('on an iPad', () => {
  it('searches above the list, which stays until something is typed', async () => {
    const { client } = await open({ size: [1180, 820] });
    await screen.findByText('A new park');
    await tap('Search');
    expect(screen.getByText('A new park')).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText('Search articles'), 'zebra');
    expect(await screen.findByText('Nothing found')).toBeOnTheScreen();
    expect(client.search).toHaveBeenCalledWith('zebra');
    expect(screen.getByRole('button', { name: 'Mark all read' })).toBeDisabled();
    await tap('Close search');
    expect(await screen.findByText('A new park')).toBeOnTheScreen();
  });

  it('goes from the sidebar to a page and back to a feed', async () => {
    const { client } = await open({ size: [1180, 820] });
    await tap('Settings');
    expect(screen).toHavePathname('/settings');
    expect(screen.getByRole('tab', { name: 'Your stats' })).toBeOnTheScreen();
    await tap('Morning Post, 3 unread');
    expect(screen).toHavePathname('/');
    await waitFor(() => expect(client.articles).toHaveBeenLastCalledWith(expect.objectContaining({ feed: 2 })));
  });

  it('has the sidebar, the list and the article side by side in landscape', async () => {
    await open({ size: [1180, 820] });
    expect(screen.getByTestId('sidebar')).toBeOnTheScreen();
    expect(screen.getByText('Pick an article')).toBeOnTheScreen();
    await fireEvent.press(await screen.findByText('A new park'));
    expect(await screen.findByText('The council voted.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /An old bridge/ })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Show sidebar' })).toBeNull();
  });

  it('keeps the sidebar behind a button in portrait', async () => {
    await open({ size: [820, 1180] });
    expect(screen.queryByTestId('sidebar')).toBeNull();
    await tap('Show sidebar');
    await tap('Settings');
    expect(screen.queryByTestId('sidebar')).toBeNull();
    expect(screen.getByRole('tab', { name: 'Profile' })).toBeSelected();
  });

  it('is the phone app in a narrow window', async () => {
    await open({ size: [507, 1180] });
    await tap('Feeds');
    expect(screen.getByRole('header', { name: 'Feeds' })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Show sidebar' })).toBeNull();
  });
});

describe('settings that change things', () => {
  const managed = { id: 1, url: 'https://t.example/feed', title: 'Tech Daily', paused: false, last_polled_at: null, last_success_at: null, last_error: 'HTTP 500', consecutive_failures: 4, score_threshold: null, tags: ['tech'], folder_id: 5 };
  const forFeeds = () => fakeClient({
    manageFeeds: jest.fn(async () => ({ feeds: [managed] })),
    folders: jest.fn(async () => ({ folders: [{ id: 5, name: 'Tech', feeds: 1 }] })),
    deleteFeed: jest.fn(async () => undefined), setFeedThreshold: jest.fn(async () => undefined), setFeedTags: jest.fn(async () => undefined),
  });
  const menu = () => jest.spyOn(ActionSheetIOS, 'showActionSheetWithOptions').mockImplementation(() => undefined);
  const press = (spy: jest.SpyInstance, text: string) => act(async () => { const [o, cb] = spy.mock.calls.at(-1); cb(o.options.indexOf(text)); });

  it('asks before a feed is unfollowed, and says why one fails', async () => {
    const client = forFeeds();
    await open({ client });
    await tap('Feeds');
    await tap('Edit feeds');
    expect(await screen.findByText('Failed 4 times: HTTP 500')).toBeOnTheScreen();
    const sheet = menu();
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await tap('Tech Daily, more');
    await press(sheet, 'Unfollow');
    expect((client as unknown as { deleteFeed: jest.Mock }).deleteFeed).not.toHaveBeenCalled();
    await answer(alert, 'Unfollow');
    expect((client as unknown as { deleteFeed: jest.Mock }).deleteFeed).toHaveBeenCalledWith(1);
  });

  // Feeds are each reader's own; pausing one stops it for everyone, so that stays an admin's.
  it('lets a reader add, sort and unfollow feeds, but not pause one', async () => {
    const client = fakeClient({
      manageFeeds: jest.fn(async () => ({ feeds: [managed] })),
      folders: jest.fn(async () => ({ folders: [{ id: 5, name: 'Tech', feeds: 1 }] })),
      addFeed: jest.fn(async () => { throw new ApiError(409, 'You already follow that feed.'); }),
    });
    await open({ client, me: { ...ADMIN, role: 'user' } });
    await tap('Feeds');
    await tap('Edit feeds');
    await screen.findByText('Failed 4 times: HTTP 500');
    expect(screen.getByLabelText('Name of folder Tech')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Delete folder Tech' })).toBeOnTheScreen();
    expect(screen.getByLabelText('New folder')).toBeOnTheScreen();
    const sheet = menu();
    await tap('Tech Daily, more');
    const options: string[] = sheet.mock.calls.at(-1)![0].options;
    expect(options).toEqual(expect.arrayContaining(['Edit feed', 'Unfollow']));
    expect(options).not.toContain('Pause feed');
    await fireEvent.changeText(screen.getByLabelText('Feed address'), 'https://t.example/feed');
    await tap('Add feed');
    expect(await screen.findByText('You already follow that feed.')).toBeOnTheScreen();
  });

  it('gives an admin the pause too', async () => {
    await open({ client: forFeeds() });
    await tap('Feeds');
    await tap('Edit feeds');
    await screen.findByText('Failed 4 times: HTTP 500');
    const sheet = menu();
    await tap('Tech Daily, more');
    expect(sheet.mock.calls.at(-1)![0].options).toContain('Pause feed');
  });

  it('sends only what changed in a feed, and only a good limit', async () => {
    const client = forFeeds();
    await open({ client });
    await tap('Feeds');
    await tap('Edit feeds');
    const sheet = menu();
    await screen.findByText('Failed 4 times: HTTP 500');
    await tap('Tech Daily, more');
    await press(sheet, 'Edit feed');
    await fireEvent.changeText(screen.getByLabelText('Score limit'), '7');
    await tap('Save feed');
    expect(screen.getByText('Use a number from 0 to 1, or leave it blank.')).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText('Score limit'), '0.4');
    await tap('Save feed');
    expect((client as unknown as { setFeedThreshold: jest.Mock }).setFeedThreshold).toHaveBeenCalledWith(1, 0.4);
    expect((client as unknown as { setFeedTags: jest.Mock }).setFeedTags).not.toHaveBeenCalled();
    expect(await screen.findByText('Saved Tech Daily.')).toBeOnTheScreen();
  });
});

it('every control is at least 44 points high', async () => {
  await open();
  await screen.findByText('A new park');
  for (const name of ['Like', 'Dislike', 'Save']) {
    const style = StyleSheet.flatten(screen.getAllByRole('button', { name })[0]!.props.style);
    expect(style.height).toBeGreaterThanOrEqual(44);
  }
});

describe('Feedback', () => {
  it('has no row while the server has none set up', async () => {
    await open({ at: '/settings' });
    await screen.findByRole('button', { name: /^Profile/ });
    expect(screen.queryByRole('button', { name: /^Send feedback/ })).toBeNull();
  });

  it('shows up when an admin turns it on elsewhere and the app comes back to the front', async () => {
    const listeners: ((s: string) => void)[] = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, fn: (s: string) => void) => {
      listeners.push(fn);
      return { remove: () => undefined };
    }) as typeof AppState.addEventListener);
    let on = false;
    const client = fakeClient({ feedbackEnabled: jest.fn(async () => on) });
    await open({ client, at: '/settings' });
    await screen.findByRole('button', { name: /^Profile/ });
    expect(screen.queryByRole('button', { name: /^Send feedback/ })).toBeNull();
    on = true; // turned on on the web
    await act(async () => listeners.forEach((fn) => fn('active')));
    expect(await screen.findByRole('button', { name: /^Send feedback/ })).toBeOnTheScreen();
  });

  it('sends what was written from its own page, then goes back to Settings', async () => {
    const client = fakeClient({ feedbackEnabled: jest.fn(async () => true) });
    await open({ client, at: '/settings' });
    await fireEvent.press(await screen.findByRole('button', { name: /^Send feedback/ }));
    expect(screen).toHavePathname('/settings/feedback');
    await fireEvent.changeText(screen.getByLabelText('Your feedback'), '  Scores feel random  ');
    await fireEvent.press(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Your feedback was sent.')).toBeOnTheScreen();
    expect(client.sendFeedback).toHaveBeenCalledWith('Scores feel random', 'phone app', []);
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    expect(screen).toHavePathname('/settings');
  });

  it('sends up to three pictures from the photo library, and one can be taken out again', async () => {
    library.mockReset();
    library
      .mockResolvedValueOnce({ canceled: false, assets: [shot(1), shot(2, { mimeType: 'image/png' })] })
      .mockResolvedValueOnce({ canceled: true, assets: null })
      .mockResolvedValueOnce({ canceled: false, assets: [shot(3), shot(4)] });
    const client = fakeClient();
    await open({ client, at: '/settings/feedback' });
    await fireEvent.changeText(await screen.findByLabelText('Your feedback'), 'The tag overlaps the title');
    await fireEvent.press(screen.getByRole('button', { name: 'Add a picture' }));
    expect(await screen.findByLabelText('Picture 2')).toBeOnTheScreen();
    expect(library).toHaveBeenLastCalledWith(expect.objectContaining({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: 3 }));
    await fireEvent.press(screen.getByRole('button', { name: 'Add another picture' })); // cancelled
    expect(screen.queryByLabelText('Picture 3')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Add another picture' }));
    expect(library).toHaveBeenLastCalledWith(expect.objectContaining({ allowsMultipleSelection: false, selectionLimit: 1 }));
    expect(await screen.findByLabelText('Picture 3')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /^Add/ })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Remove picture 1' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText('Your feedback was sent.')).toBeOnTheScreen();
    const sent = (client.sendFeedback.mock.calls[0] as unknown[])[2] as { uri: string; name: string; type: string }[];
    expect(sent.map((p) => [p.uri, p.type])).toEqual([['file:///tmp/shot2.jpg', 'image/png'], ['file:///tmp/shot3.jpg', 'image/jpeg']]);
    expect(sent[0].name).toMatch(/\.png$/);
  });

  it('leaves out a picture over 5 MB and says why, and says so when the library will not open', async () => {
    library.mockReset();
    library
      .mockResolvedValueOnce({ canceled: false, assets: [shot(1, { fileSize: 6_000_000 }), shot(2)] })
      .mockRejectedValueOnce(new Error('no access'));
    await open({ at: '/settings/feedback' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Add a picture' }));
    expect(await screen.findByText('A picture may be at most 5 MB.')).toBeOnTheScreen();
    expect(screen.getByLabelText('Picture 1')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Picture 2')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Add another picture' }));
    expect(await screen.findByText('The photo library could not be opened.')).toBeOnTheScreen();
  });

  it("shows the server's sentence when it refuses", async () => {
    const client = fakeClient({
      sendFeedback: jest.fn(async () => { throw new ApiError(429, "That's a lot of feedback for one hour. Try again later."); }),
    });
    await open({ client, at: '/settings/feedback' });
    await fireEvent.changeText(await screen.findByLabelText('Your feedback'), 'again');
    await fireEvent.press(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText("That's a lot of feedback for one hour. Try again later.")).toBeOnTheScreen();
  });
});

describe('Feedback settings', () => {
  const VIEW = { source: 'env' as const, enabled: false, url: 'https://todo.example/api/v1/feedback', key_set: true, list: '', available: true, unavailable_reason: '' };
  const client = (over: Record<string, unknown> = {}) => {
    let enabled = false;
    return fakeClient({
      feedbackEnabled: jest.fn(async () => enabled),
      feedbackSettings: jest.fn(async () => VIEW),
      saveFeedbackSettings: jest.fn(async (patch: Record<string, unknown>) => {
        if (patch.url === 'nope') throw new ApiError(400, 'Enter the full address, such as https://todo.example.com/api/v1/feedback.');
        enabled = patch.enabled as boolean;
        return { ...VIEW, ...patch, key: undefined, key_set: patch.key === undefined ? VIEW.key_set : patch.key !== '', source: 'app' };
      }),
      ...over,
    });
  };

  it('is an admin setting only', async () => {
    await open({ me: { ...ADMIN, role: 'user' }, at: '/settings' });
    await screen.findByRole('button', { name: /^Profile/ });
    expect(screen.queryByRole('button', { name: /^Feedback/ })).toBeNull();
  });

  it('turns feedback on with a list, and Send feedback appears; the key stays unless typed or removed', async () => {
    const c = client();
    await open({ client: c, at: '/settings' });
    await fireEvent.press(await screen.findByRole('button', { name: /^Feedback/ }));
    expect(screen).toHavePathname('/settings/feedback-settings');
    expect(await screen.findByText(/come from the server's environment/)).toBeOnTheScreen();
    expect(screen.getByLabelText('API key')).toHaveProp('placeholder', 'Saved');
    await fireEvent(screen.getByLabelText('Send feedback'), 'valueChange', true);
    await fireEvent.changeText(screen.getByLabelText('List'), ' News bugs ');
    const asked = c.feedbackEnabled.mock.calls.length;
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Saved. The Feedback button is on.')).toBeOnTheScreen();
    expect(c.saveFeedbackSettings).toHaveBeenLastCalledWith({ enabled: true, url: VIEW.url, list: 'News bugs' });
    await waitFor(() => expect(c.feedbackEnabled.mock.calls.length).toBeGreaterThan(asked)); // Send feedback shows at once

    await fireEvent(screen.getByLabelText('Send feedback'), 'valueChange', false);
    await fireEvent(screen.getByLabelText('Remove the saved key'), 'valueChange', true);
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(c.saveFeedbackSettings).toHaveBeenLastCalledWith({ enabled: false, url: VIEW.url, list: 'News bugs', key: '' }));

    await fireEvent.changeText(screen.getByLabelText('API key'), ' news_key ');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(c.saveFeedbackSettings).toHaveBeenLastCalledWith({ enabled: false, url: VIEW.url, list: 'News bugs', key: 'news_key' }));

    await fireEvent.changeText(screen.getByLabelText('Feedback server'), 'nope');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Enter the full address/)).toBeOnTheScreen();
  });

  it("is read-only with the server's reason when it can't save", async () => {
    const c = client({ feedbackSettings: jest.fn(async () => ({ ...VIEW, available: false, unavailable_reason: 'No APP_SECRET here.', key_unreadable: true })) });
    await open({ client: c, at: '/settings/feedback-settings' });
    expect(await screen.findByText('No APP_SECRET here.')).toBeOnTheScreen();
    expect(screen.getByText('The API key has to be entered again')).toBeOnTheScreen();
    expect(screen.getByLabelText('List')).toHaveProp('editable', false);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });
});

describe('new articles', () => {
  const FRESH = article(9, 'A story that just came in');
  /** A server whose pipeline has run once; `newRun` makes it run again with one more article. */
  function server() {
    const now = { run: '2026-08-01T10:00:00Z', articles: ARTICLES };
    const client = fakeClient({
      status: jest.fn(async () => ({ high_score: [], last_poll_at: null, last_pipeline_run_at: now.run, feed_count: 2, article_counts: {} })),
      articles: jest.fn(async () => ({ articles: now.articles, next_offset: null, diagnosis: null })),
    });
    const newRun = () => { now.run = '2026-08-01T10:30:00Z'; now.articles = [FRESH, ...ARTICLES]; };
    return { client, newRun };
  }
  /** Two minutes on this suite's fake clock: the app's own check runs. */
  const tick = () => act(async () => { await jest.advanceTimersByTimeAsync(120_000); });
  /** The app going away and coming back to the front, which checks at once. */
  function appState() {
    const listeners: ((s: string) => void)[] = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, fn: (s: string) => void) => {
      listeners.push(fn);
      return { remove: () => undefined };
    }) as typeof AppState.addEventListener);
    return (to: 'active' | 'background') => act(async () => listeners.forEach((fn) => fn(to)));
  }

  it('come into the list by themselves when it is at its top', async () => {
    const { client, newRun } = server();
    await open({ client });
    await screen.findByText('A new park');
    await waitFor(() => expect(client.status).toHaveBeenCalledTimes(1));
    await tick();
    expect(screen.queryByText(FRESH.title)).toBeNull(); // nothing ran
    newRun();
    await tick();
    expect(await screen.findByText(FRESH.title)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'New articles' })).toBeNull();
  });

  it('are offered when the list is scrolled down, and come with the button', async () => {
    const goTo = appState();
    const { client, newRun } = server();
    await open({ client });
    await screen.findByText('A new park');
    await waitFor(() => expect(client.status).toHaveBeenCalledTimes(1));
    // Scrolled down, as the list reports it (its onScroll; the test renderer has no native scroll view).
    const list = screen.getByTestId('article-list');
    await act(async () => list.props.onScroll({ nativeEvent: { contentOffset: { x: 0, y: 600 }, contentSize: { height: 2000, width: 400 }, layoutMeasurement: { height: 800, width: 400 }, zoomScale: 1 } }));
    newRun();
    await goTo('background');
    await goTo('active');
    const offer = await screen.findByRole('button', { name: 'New articles' });
    expect(screen.queryByText(FRESH.title)).toBeNull(); // offered, not pushed in
    const toTop = jest.spyOn(FlatList.prototype, 'scrollToOffset');
    await fireEvent.press(offer);
    expect(toTop).toHaveBeenCalledWith({ offset: 0, animated: false });
    expect(await screen.findByText(FRESH.title)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'New articles' })).toBeNull();
  });

  it('are asked for at once when the app comes back to the front, and not while it is away', async () => {
    const goTo = appState();
    const { client, newRun } = server();
    await open({ client });
    await screen.findByText('A new park');
    await waitFor(() => expect(client.status).toHaveBeenCalledTimes(1));
    await goTo('background');
    await tick();
    expect(client.status).toHaveBeenCalledTimes(1);
    newRun();
    await goTo('active');
    expect(await screen.findByText(FRESH.title)).toBeOnTheScreen();
  });



});
