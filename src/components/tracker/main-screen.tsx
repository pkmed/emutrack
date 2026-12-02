'use client'

import { useState } from 'react'
import { CircleAlert, Eye, Loader2, RefreshCw, Search, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { isPending, type Category, type TrackedRepo } from '@/lib/tracker/types'
import { timeAgo } from '@/lib/tracker/format'

interface MainScreenProps {
  repos: TrackedRepo[]
  categories: Category[]
  loaded: boolean
  /** Repositories part of the running bulk check (global or per-category). */
  bulkIds: ReadonlySet<string>
  /** True while the bulk check covers every repository. */
  bulkIsAll: boolean
  checkingIds: ReadonlySet<string>
  onCheckMany: (ids: string[]) => void
  onCheckRepo: (id: string) => void
  onMarkSeen: (id: string) => void
  onOpenDetails: (id: string) => void
  onManageRepos: () => void
}

type Tab = { kind: 'all' } | { kind: 'uncategorized' } | { kind: 'category'; id: string }

const TAB_STORAGE_KEY = 'emutrack.activeTab'

function readStoredTab(): Tab {
  if (typeof window === 'undefined') return { kind: 'all' }
  try {
    const raw = window.localStorage.getItem(TAB_STORAGE_KEY)
    if (raw === 'uncategorized') return { kind: 'uncategorized' }
    if (raw?.startsWith('cat:')) return { kind: 'category', id: raw.slice(4) }
  } catch {
    // Private mode or blocked storage — default tab is fine.
  }
  return { kind: 'all' }
}

function tabKey(tab: Tab): string {
  if (tab.kind === 'all') return 'all'
  if (tab.kind === 'uncategorized') return 'uncategorized'
  return `cat:${tab.id}`
}

function tabLabel(tab: Tab, categories: Category[]): string {
  if (tab.kind === 'all') return 'All'
  if (tab.kind === 'uncategorized') return 'Uncategorized'
  return categories.find((c) => c.id === tab.id)?.name ?? 'All'
}

function scopeIds(tab: Tab, repos: TrackedRepo[]): TrackedRepo[] {
  if (tab.kind === 'all') return repos
  if (tab.kind === 'uncategorized') return repos.filter((r) => !r.categoryId)
  return repos.filter((r) => r.categoryId === tab.id)
}

function statusLine(repo: TrackedRepo, checking: boolean): { text: string; error: boolean } {
  if (checking) return { text: 'Checking…', error: false }
  if (repo.lastStatus === 'error' && repo.lastError) {
    return { text: `Check failed: ${repo.lastError}`, error: true }
  }
  if (repo.lastStatus === 'empty') {
    return { text: `No releases found · checked ${timeAgo(repo.lastCheckedAt)}`, error: false }
  }
  if (repo.lastStatus === 'ok') {
    return { text: `Checked ${timeAgo(repo.lastCheckedAt)}`, error: false }
  }
  return { text: 'Not checked yet', error: false }
}

interface TabButtonProps {
  label: string
  active: boolean
  /** Accent color for category tabs; null uses the theme primary (All/Uncategorized). */
  color: string | null
  pending: number
  onSelect: () => void
}

function TabButton({ label, active, color, pending, onSelect }: TabButtonProps) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onSelect}
      className={`flex items-center gap-1.5 whitespace-nowrap rounded-t-md border-b-2 px-2.5 pb-2 pt-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring ${
        active ? 'text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'
      } ${!color && active ? 'border-primary' : ''}`}
      style={color ? { borderBottomColor: active ? color : 'transparent' } : undefined}
    >
      {pending > 0 && (
        <span
          className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] font-semibold leading-none text-primary-foreground"
          aria-label={`${pending} with unseen releases`}
        >
          {pending}
        </span>
      )}
      {label}
    </button>
  )
}

export function MainScreen({
  repos,
  categories,
  loaded,
  bulkIds,
  bulkIsAll,
  checkingIds,
  onCheckMany,
  onCheckRepo,
  onMarkSeen,
  onOpenDetails,
  onManageRepos,
}: MainScreenProps) {
  const [storedTab, setStoredTab] = useState<Tab>(readStoredTab)
  const [query, setQuery] = useState('')

  if (!loaded) {
    return (
      <div className="flex flex-col gap-4 py-4" aria-busy="true" aria-label="Loading repositories">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-36 w-full" />
        <Skeleton className="h-36 w-full" />
      </div>
    )
  }

  if (repos.length === 0) {
    return (
      <div className="py-4">
        <Card>
          <CardContent className="flex flex-col items-center gap-4 p-8 text-center">
            <p className="max-w-sm text-sm text-muted-foreground">
              Track releases of your favorite emulators hosted on GitHub or compatible self-hosted
              instances. Add your first repository to get started.
            </p>
            <Button onClick={onManageRepos}>
              Add a repository
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  const hasCategories = categories.length > 0
  const uncategorizedCount = repos.filter((r) => !r.categoryId).length
  const pendingCount = repos.filter(isPending).length
  const bulkActive = bulkIds.size > 0

  // Tabs exist only once the user has created categories; before that the
  // plain list (current behavior) is shown. The Uncategorized pseudo-tab
  // appears only when something is actually uncategorized.
  const tabs: Tab[] = hasCategories
    ? [
        { kind: 'all' as const },
        ...(uncategorizedCount > 0 ? [{ kind: 'uncategorized' as const }] : []),
        ...categories.map((c) => ({ kind: 'category' as const, id: c.id })),
      ]
    : []

  // Validate the remembered tab against current data (deleted category,
  // no uncategorized repos anymore) and fall back to All.
  const tabValid =
    (storedTab.kind === 'all') ||
    (storedTab.kind === 'uncategorized' && uncategorizedCount > 0) ||
    (storedTab.kind === 'category' && categories.some((c) => c.id === storedTab.id))
  const activeTab: Tab = tabValid ? storedTab : { kind: 'all' }

  const selectTab = (tab: Tab) => {
    setStoredTab(tab)
    try {
      window.localStorage.setItem(TAB_STORAGE_KEY, tabKey(tab))
    } catch {
      // Ignore storage failures — the tab simply won't persist.
    }
  }

  const scoped = scopeIds(activeTab, repos)
  const needle = query.trim().toLowerCase()
  const filtered =
    needle.length > 0
      ? scoped.filter(
          (r) => r.name.toLowerCase().includes(needle) || r.url.toLowerCase().includes(needle)
        )
      : scoped
  const pendingInScope = scoped.filter(isPending).length
  const scopeIdList = scoped.map((r) => r.id)

  return (
    <div className="py-4">
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {bulkIsAll
            ? 'Checking all repositories…'
            : pendingCount > 0
              ? `${pendingCount} of ${repos.length} ${repos.length === 1 ? 'repository has' : 'repositories have'} unseen releases`
              : 'All releases acknowledged'}
        </p>
        <Button
          onClick={() => onCheckMany(repos.map((r) => r.id))}
          disabled={bulkActive}
          className="w-full sm:w-auto"
        >
          {bulkIsAll ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <RefreshCw className="h-4 w-4" aria-hidden />
          )}
          Check updates
        </Button>
      </div>

      {hasCategories && (
        <div
          className="scrollbar-thin mb-4 flex gap-1 overflow-x-auto border-b"
          role="tablist"
          aria-label="Repository categories"
        >
          {tabs.map((tab) => {
            const inTab = scopeIds(tab, repos)
            const pending = inTab.filter(isPending).length
            return (
              <TabButton
                key={tabKey(tab)}
                label={tabLabel(tab, categories)}
                active={tabKey(tab) === tabKey(activeTab)}
                color={tab.kind === 'category' ? categories.find((c) => c.id === tab.id)?.color ?? null : null}
                pending={pending}
                onSelect={() => selectTab(tab)}
              />
            )
          })}
        </div>
      )}

      {hasCategories && (
        <div role="tabpanel" aria-label={`${tabLabel(activeTab, categories)} tab`} className="mb-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative sm:max-w-xs sm:flex-1">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter by name or URL"
                className="pl-8 pr-8"
                aria-label="Filter repositories by name or URL"
              />
              {query.length > 0 && (
                <button
                  type="button"
                  className="absolute right-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => setQuery('')}
                  aria-label="Clear filter"
                >
                  <X className="h-4 w-4" aria-hidden />
                </button>
              )}
            </div>
            <Button
              variant="outline"
              onClick={() => onCheckMany(scopeIdList)}
              disabled={bulkActive || scopeIdList.length === 0}
              className="w-full sm:w-auto"
            >
              {!bulkIsAll && bulkActive ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <RefreshCw className="h-4 w-4" aria-hidden />
              )}
              {activeTab.kind === 'all' ? 'Check all updates' : 'Check category updates'}
            </Button>
          </div>
        </div>
      )}

      {filtered.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-muted-foreground">
            {needle.length > 0
              ? `Nothing in this tab matches "${query.trim()}".`
              : activeTab.kind === 'uncategorized'
                ? 'No uncategorized repositories.'
                : 'No repositories in this category yet — add or edit one via Manage → Repos.'}
          </CardContent>
        </Card>
      ) : (
        <ul className="flex flex-col gap-3" aria-label="Tracked repositories">
          {filtered.map((repo) => {
            const checking = checkingIds.has(repo.id)
            const pending = isPending(repo)
            const status = statusLine(repo, checking)
            return (
              <li key={repo.id}>
                <Card
                  role="button"
                  tabIndex={0}
                  aria-label={`Open release details for ${repo.name}`}
                  onClick={() => onOpenDetails(repo.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      onOpenDetails(repo.id)
                    }
                  }}
                  className={`cursor-pointer transition-colors hover:border-ring/50 focus-visible:outline-2 focus-visible:outline-ring ${
                    pending ? 'border-amber-500/40' : undefined
                  }`}
                >
                  <CardContent className="flex flex-col gap-3 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate font-medium">{repo.name}</span>
                      {pending ? (
                        <Badge className="shrink-0 border-amber-500/30 bg-amber-500/15 text-amber-600 dark:text-amber-400">
                          New release
                        </Badge>
                      ) : repo.lastStatus === 'ok' ? (
                        <Badge variant="secondary" className="shrink-0">
                          Up to date
                        </Badge>
                      ) : null}
                    </div>

                    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                      <div className="min-w-0">
                        <dt className="text-xs text-muted-foreground">Acknowledged</dt>
                        <dd className="truncate font-mono text-sm" title={repo.acknowledged?.tag ?? undefined}>
                          {repo.acknowledged?.tag ?? '—'}
                        </dd>
                      </div>
                      <div className="min-w-0">
                        <dt className="text-xs text-muted-foreground">Latest</dt>
                        <dd
                          className={`truncate font-mono text-sm ${pending ? 'font-semibold' : ''}`}
                          title={repo.latest?.tag ?? undefined}
                        >
                          {repo.latest?.tag ?? '—'}
                        </dd>
                      </div>
                    </dl>

                    <div className="flex items-center justify-between gap-2">
                      <p
                        className={`flex min-w-0 items-center gap-1.5 text-xs ${status.error ? 'text-destructive' : 'text-muted-foreground'}`}
                        title={status.text}
                      >
                        {checking ? (
                          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden />
                        ) : status.error ? (
                          <CircleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden />
                        ) : null}
                        <span className="line-clamp-2">{status.text}</span>
                      </p>
                      {pending && (
                        <Button
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation()
                            onMarkSeen(repo.id)
                          }}
                          className="shrink-0"
                        >
                          <Eye className="h-4 w-4" aria-hidden />
                          Mark as seen
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
