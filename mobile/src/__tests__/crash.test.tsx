import { Text } from 'react-native';
import { fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { CrashScreen } from '../shell/CrashScreen';

let broken = true;
const Page = () => {
  if (broken) throw new Error('a detail nobody should read');
  return <Text>Fine</Text>;
};

afterEach(() => jest.restoreAllMocks());

it('shows a page of ours when a screen breaks, and loads it again', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  await renderRouter({ index: { default: Page, ErrorBoundary: CrashScreen } as never });
  expect(await screen.findByText('This page stopped working')).toBeOnTheScreen();
  expect(screen.queryByText(/a detail nobody/)).toBeNull();
  broken = false;
  await fireEvent.press(screen.getByRole('button', { name: 'Load again' }));
  expect(await screen.findByText('Fine')).toBeOnTheScreen();
});
