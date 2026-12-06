import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { ChartNoAxesColumn, CircleAlert, FileSearch, Shield } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

function subscribeToHash(update: () => void) {
  window.addEventListener('hashchange', update)
  return () => window.removeEventListener('hashchange', update)
}

function getHash() {
  return window.location.hash.slice(1)
}

export function useHashView<T extends string>(keys: readonly T[]): T {
  const hash = useSyncExternalStore(subscribeToHash, getHash)
  return keys.find((key) => key === hash) ?? keys[0]
}

export function Shell({ area, label, view, navigation, status, sidebarFooter, children }: {
  area: string
  label: string
  view: string
  navigation: readonly { id: string; label: string; icon: LucideIcon }[]
  status?: ReactNode
  sidebarFooter?: ReactNode
  children: ReactNode
}) {
  const main = useRef<HTMLElement>(null)
  const previousView = useRef(view)

  useEffect(() => {
    document.title = `${label} · Secure Research Platform`
    if (previousView.current !== view) {
      previousView.current = view
      main.current?.focus({ preventScroll: true })
      window.scrollTo(0, 0)
    }
  }, [label, view])

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content" onClick={(event) => {
        event.preventDefault()
        main.current?.focus()
      }}>Skip to content</a>
      <aside className="sidebar">
        <a className="brand" href={'#' + navigation[0].id}>
          <span className="brand-emblem"><Shield size={22} strokeWidth={2} aria-hidden="true" /></span>
          <span><strong>Secure Research</strong><small>Platform</small></span>
        </a>
        <p className="nav-caption">{area}</p>
        <nav aria-label={area} className="navigation">
          {navigation.map(({ id, label: item, icon: Icon }) => (
            <a key={id} href={'#' + id} aria-current={view === id ? 'page' : undefined}>
              <Icon size={18} strokeWidth={1.8} aria-hidden="true" /><span>{item}</span>
            </a>
          ))}
        </nav>
        {sidebarFooter && <div className="sidebar-footer">{sidebarFooter}</div>}
      </aside>
      <div className="workspace">
        <header className="topbar">
          <p className="breadcrumb"><span>{area}</span><span aria-hidden="true">/</span><strong>{label}</strong></p>
          {status}
        </header>
        <main className="content" ref={main} id="main-content" tabIndex={-1}>{children}</main>
      </div>
    </div>
  )
}

export function PageHeading({ title, description, action }: { title: string; description: string; action?: ReactNode }) {
  return <header className="page-heading"><div><h1>{title}</h1><p>{description}</p></div>{action}</header>
}

export function SectionHeader({ title, detail, action }: { title: string; detail?: string; action?: ReactNode }) {
  return (
    <header className="panel-heading">
      <div><h2>{title}</h2>{detail && <p>{detail}</p>}</div>
      {action}
    </header>
  )
}

export function EmptyState({ title, detail, chart = false }: { title: string; detail: string; chart?: boolean }) {
  const Icon = chart ? ChartNoAxesColumn : FileSearch
  return (
    <div className="empty-state">
      <span className="empty-icon"><Icon size={19} aria-hidden="true" /></span>
      <strong>{title}</strong><p>{detail}</p>
    </div>
  )
}

export function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="notice" role="alert">
      <CircleAlert size={18} aria-hidden="true" />
      <div><strong>{title}</strong><div className="notice-detail">{children}</div></div>
    </div>
  )
}
