import type { ReactNode } from 'react'
import { AppIcon } from '../daylight/ui'

/** The card shared by sign in, new account and first setup. */
export default function AuthCard({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <div className="dl-signin">
      <main>
        <header>
          <AppIcon app="news" size={64} />
          <h1>{title}</h1>
          {sub && <p className="dl-muted">{sub}</p>}
        </header>
        {children}
      </main>
    </div>
  )
}
