import { Slot } from 'expo-router';
import { NativeTabs } from 'expo-router/native-tabs';

import { tintOf, useDs, useLayout } from '../ds';

const TABS = [
  { name: 'feeds', label: 'Open menu', symbol: 'line.3.horizontal' },
  { name: 'index', label: 'Articles', symbol: 'newspaper' },
  { name: 'one', label: 'One at a time', symbol: 'rectangle.stack' },
] as const;

/** The system's tab bar on phones. On an iPad the sidebar does this job, so only the page is drawn. */
export function Tabs() {
  const ds = useDs();
  if (!useLayout().phone) return <Slot />;
  return (
    <NativeTabs tintColor={tintOf(ds)}>
      {TABS.map((t) => (
        // The pages leave their own room for the bar (`useLayout().bottom`).
        <NativeTabs.Trigger key={t.name} name={t.name} disableAutomaticContentInsets>
          <NativeTabs.Trigger.Icon sf={t.symbol} />
          <NativeTabs.Trigger.Label>{t.label}</NativeTabs.Trigger.Label>
        </NativeTabs.Trigger>
      ))}
    </NativeTabs>
  );
}
