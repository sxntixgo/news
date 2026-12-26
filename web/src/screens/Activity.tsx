import { useEffect, useRef } from 'react';
import { accountsOverHttp } from '../daylight/accounts.js';
import { activityOverHttp, activityScreen } from '../daylight/activity.js';

/** Settings, Activity: who signed in, from where, and what changed. The screen every app has. */
export function Activity() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const accounts = accountsOverHttp('/api/v1/admin/accounts');
    return activityScreen(root.current!, {
      ...activityOverHttp('/api/v1/admin/activity'),
      people: async () => (await accounts.load()).accounts.map((a) => ({ id: a.id, name: a.name || a.login })),
    });
  }, []);
  return <div ref={root} />;
}
