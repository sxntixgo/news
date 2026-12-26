import { useEffect, useRef } from 'react';
import { api } from '../api/client';
import { accountsOverHttp, accountsScreen } from '../daylight/accounts.js';

/** Settings, Users: the screen every app has, with this app's own way to give somebody a new password. */
export function Users() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => accountsScreen(root.current!, {
    ...accountsOverHttp('/api/v1/admin/accounts'),
    password: async (id) => (await api.newPassword(id)).password,
    loses: 'Their votes and what they read go too.',
  }), []);
  return <div ref={root} />;
}
