/**
 * The unread count, drawn into the tab icon.
 *
 * Built as an SVG string, never on a canvas. A canvas read back with
 * `toDataURL()` is exactly what fingerprinting protection intercepts: LibreWolf
 * ships `privacy.resistFingerprinting` on, Firefox and Tor Browser offer it, and
 * there the read-back returns a blank or randomised image, so the tab showed
 * noise instead of the icon. Building the markup touches no pixels, so there is
 * nothing to intercept, and it stays sharp at any tab size.
 */
export function faviconSvg(unread: number, dark: boolean): string {
  const fg = dark ? '#f0f0f0' : '#1a1a1a';
  const bg = dark ? '#1a1a1a' : '#f0f0f0';
  const font = 'system-ui, -apple-system, sans-serif';
  let badge = '';
  if (unread > 0) {
    const label = unread > 99 ? '99+' : String(unread);
    // Three digits at 11px do not fit in a 16px circle.
    const size = unread > 99 ? 8 : 11;
    badge =
      `<circle cx="24" cy="8" r="8" fill="#ef4444"/>` +
      `<text x="24" y="9" fill="#ffffff" font-family="${font}" font-size="${size}" font-weight="700" ` +
      `text-anchor="middle" dominant-baseline="central">${label}</text>`;
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">` +
    `<rect width="32" height="32" rx="6" fill="${fg}"/>` +
    `<text x="16" y="17" fill="${bg}" font-family="${font}" font-size="20" font-weight="700" ` +
    `text-anchor="middle" dominant-baseline="central">B</text>` +
    badge +
    `</svg>`
  );
}

export function drawFavicon(unread: number): void {
  const link = document.getElementById('favicon') as HTMLLinkElement | null;
  if (!link) return;
  const dark = document.documentElement.dataset.theme === 'dark';

  // Replace the element; do not mutate it. Chrome repaints the tab when `href`
  // changes on the existing <link>, and Firefox often does not -- it keeps the
  // icon it first parsed, or renders nothing. Swapping the node makes the
  // browser parse a fresh declaration.
  const fresh = document.createElement('link');
  fresh.id = 'favicon';
  fresh.rel = 'icon';
  fresh.type = 'image/svg+xml';
  fresh.href = 'data:image/svg+xml,' + encodeURIComponent(faviconSvg(unread, dark));
  link.replaceWith(fresh);

  // Installed as a PWA, the OS badge is the one people actually see.
  const nav = navigator as Navigator & {
    setAppBadge?: (n?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  if (unread > 0) nav.setAppBadge?.(unread).catch(() => {});
  else nav.clearAppBadge?.().catch(() => {});
}

/**
 * Ask once, on a real click.
 *
 * Browsers reject a permission prompt that is not tied to a gesture, and one
 * fired on load is the kind of thing people deny reflexively and never revisit.
 */
export function askForNotificationsOnce(): void {
  if (!('Notification' in window) || Notification.permission !== 'default') return;
  const ask = () => {
    void Notification.requestPermission();
    document.body.removeEventListener('click', ask);
  };
  document.body.addEventListener('click', ask, { once: true });
}

/** Alert on articles the server judged worth interrupting for. */
export function notifyHighScores(items: { id: number; title: string }[]): void {
  if (!items.length) return;
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  for (const a of items) {
    // The server returns each article once per reader, so there is no
    // client-side dedupe here to get wrong.
    const n = new Notification('Worth reading', { body: a.title, tag: `article-${a.id}` });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  }
}
