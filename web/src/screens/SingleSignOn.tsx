import { useEffect, useRef } from 'react';
import type { SSOSettings } from '@shared/api';
import { api } from '../api/client';
import { ssoScreen } from '../daylight/sso.js';

const viewOf = (s: SSOSettings) => ({ ...s, locked: s.available ? undefined : s.unavailable_reason });

/** Settings, Single sign-on: the screen every app has. The secret is write-only. */
export function SingleSignOn() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => ssoScreen(root.current!, {
    sub: "The provider's groups decide who may sign in: news-admins and news-users. The first sign-in creates the account.",
    load: async () => viewOf(await api.ssoSettings()),
    save: async (patch) => viewOf(await api.saveSSOSettings(patch)),
    test: async (issuer) => (await api.testSSOIssuer(issuer)).authorization_endpoint,
  }), []);
  return <div ref={root} />;
}
