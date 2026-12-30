'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Database, EllipsisVertical, Tags } from 'lucide-react'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Toaster } from '@/components/ui/sonner'
import { DetailsScreen } from '@/components/tracker/details-screen'
import { MainScreen } from '@/components/tracker/main-screen'
import { ReposScreen, type RepoDraft } from '@/components/tracker/repos-screen'
import { SettingsScreen } from '@/components/tracker/settings-screen'
import { CategoriesScreen, type CategoryDraft } from '@/components/tracker/categories-screen'
import { ThemeToggle } from '@/components/tracker/theme-toggle'
import { fetchLatestRelease, repoKey } from '@/lib/tracker/sources'
import { loadScraperApiKey } from '@/lib/tracker/settings'
import {
  deleteCategory as dbDeleteCategory,
  deleteRepo as dbDeleteRepo,
  loadCategories,
  loadRepos,
  replaceAllCategories,
  replaceAllRepos,
  saveCategory as dbSaveCategory,
  saveRepo as dbSaveRepo,
} from '@/lib/tracker/storage'
import { isValidHex } from '@/lib/tracker/colors'
import {
  isPending,
  newId,
  type Category,
  type ExportConfig,
  type ExportedCategory,
  type ExportedRepo,
  type TrackedRepo,
} from '@/lib/tracker/types'

type View =
  | { name: 'main' }
  | { name: 'repos' }
  | { name: 'categories' }
  | { name: 'settings' }
  | { name: 'details'; repoId: string }

interface PendingImport {
  repos: ExportedRepo[]
  categories: ExportedCategory[]
}

function repoFromExport(e: ExportedRepo, categoryId: string | null): TrackedRepo {
  const tag = e.lastAcknowledgedVersion
  return {
    id: newId(),
    name: e.name,
    url: e.url,
    acknowledged: tag
      ? {
          releaseId: e.lastAcknowledgedReleaseId ?? null,
          tag,
          title: e.lastAcknowledgedTitle ?? null,
          publishedAt: e.lastAcknowledgedPublishedAt ?? null,
        }
      : null,
    latest: null,
    lastCheckedAt: null,
    lastError: null,
    lastStatus: 'idle',
    relay: e.relay === true,
    paused: e.paused === true,
    categoryId,
  }
}

function validateImportFile(
  json: unknown
): { ok: true; repos: ExportedRepo[]; categories: ExportedCategory[] } | { ok: false; error: string } {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    return { ok: false, error: 'Not a valid configuration file (expected a JSON object).' }
  }
  const obj = json as Record<string, unknown>
  if (obj.version !== 1) {
    return { ok: false, error: `Unsupported configuration version: ${String(obj.version)}. This app understands version 1.` }
  }
  if (!Array.isArray(obj.repositories)) {
    return { ok: false, error: 'Missing "repositories" array.' }
  }

  // Categories are optional (files from versions before categories don't
  // have them). Colors must be #rrggbb — what the color picker produces.
  const categories: ExportedCategory[] = []
  if (obj.categories !== undefined && obj.categories !== null) {
    if (!Array.isArray(obj.categories)) {
      return { ok: false, error: '"categories" must be an array.' }
    }
    const seenNames = new Set<string>()
    for (let i = 0; i < obj.categories.length; i++) {
      const item = obj.categories[i] as Record<string, unknown> | null
      if (typeof item !== 'object' || item === null) {
        return { ok: false, error: `Category #${i + 1} is not an object.` }
      }
      const name = typeof item.name === 'string' ? item.name.trim() : ''
      if (!name) return { ok: false, error: `Category #${i + 1} is missing a name.` }
      if (!isValidHex(item.color)) {
        return { ok: false, error: `Category "${name}" does not have a valid #rrggbb color.` }
      }
      const key = name.toLowerCase()
      if (seenNames.has(key)) continue // tolerate duplicates, keep the first
      seenNames.add(key)
      categories.push({ name, color: item.color })
    }
  }

  const out: ExportedRepo[] = []
  for (let i = 0; i < obj.repositories.length; i++) {
    const item = obj.repositories[i] as Record<string, unknown> | null
    if (typeof item !== 'object' || item === null) {
      return { ok: false, error: `Repository #${i + 1} is not an object.` }
    }
    const name = typeof item.name === 'string' ? item.name.trim() : ''
    const url = typeof item.url === 'string' ? item.url.trim() : ''
    if (!name) return { ok: false, error: `Repository #${i + 1} is missing a name.` }
    if (!url || !/^https?:\/\//i.test(url)) {
      return { ok: false, error: `Repository "${name}" does not have a valid http(s) URL.` }
    }
    out.push({
      name,
      url,
      lastAcknowledgedVersion: typeof item.lastAcknowledgedVersion === 'string' ? item.lastAcknowledgedVersion : null,
      lastAcknowledgedReleaseId:
        typeof item.lastAcknowledgedReleaseId === 'string' ? item.lastAcknowledgedReleaseId : null,
      lastAcknowledgedTitle: typeof item.lastAcknowledgedTitle === 'string' ? item.lastAcknowledgedTitle : null,
      lastAcknowledgedPublishedAt:
        typeof item.lastAcknowledgedPublishedAt === 'string' ? item.lastAcknowledgedPublishedAt : null,
      relay: item.relay === true,
      paused: item.paused === true,
      category:
        typeof item.category === 'string' && item.category.trim().length > 0
          ? item.category.trim()
          : null,
    })
  }
  return { ok: true, repos: out, categories }
}

export default function EmuTrackApp() {
  const [repos, setRepos] = useState<TrackedRepo[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [view, setView] = useState<View>({ name: 'main' })
  const [bulkIds, setBulkIds] = useState<ReadonlySet<string>>(new Set())
  /** Tab key the running bulk was started from; null when idle. */
  const [bulkScopeKey, setBulkScopeKey] = useState<string | null>(null)
  const [checkingIds, setCheckingIds] = useState<ReadonlySet<string>>(new Set())
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null)
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge')

  // Mirrors of state for use inside stable async callbacks.
  const reposRef = useRef<TrackedRepo[]>([])
  const categoriesRef = useRef<Category[]>([])
  const bulkRef = useRef(false)
  const checkingIdsRef = useRef<Set<string>>(new Set())
  const fileInputRef = useRef<HTMLInputElement>(null)

  const applyRepos = useCallback((next: TrackedRepo[]) => {
    const sorted = [...next].sort((a, b) => a.name.localeCompare(b.name))
    reposRef.current = sorted
    setRepos(sorted)
  }, [])

  const applyCategories = useCallback((next: Category[]) => {
    const ordered = [...next].sort(
      (a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name)
    )
    categoriesRef.current = ordered
    setCategories(ordered)
  }, [])

  useEffect(() => {
    Promise.all([loadRepos(), loadCategories()])
      .then(([rows, cats]) => {
        applyRepos(rows)
        applyCategories(cats)
        setLoaded(true)
      })
      .catch((err: unknown) => {
        setLoadError(err instanceof Error ? err.message : 'Failed to open local storage.')
        setLoaded(true)
      })
  }, [applyRepos, applyCategories])

  /* ------------------------------ mutations ------------------------------ */

  const mutateRepo = useCallback(
    async (id: string, patch: Partial<TrackedRepo>) => {
      const current = reposRef.current.find((r) => r.id === id)
      if (!current) return
      const updated: TrackedRepo = { ...current, ...patch }
      applyRepos(reposRef.current.map((r) => (r.id === id ? updated : r)))
      try {
        await dbSaveRepo(updated)
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Could not save to local storage.')
      }
    },
    [applyRepos]
  )

  const handleSaveRepo = useCallback(
    async (draft: RepoDraft) => {
      const existing = reposRef.current.find((r) => r.id === draft.id)
      if (existing) {
        await mutateRepo(draft.id, {
          name: draft.name,
          url: draft.url,
          relay: draft.relay,
          categoryId: draft.categoryId,
          paused: draft.paused,
        })
        toast.success('Repository updated')
      } else {
        const repo: TrackedRepo = {
          id: draft.id,
          name: draft.name,
          url: draft.url,
          acknowledged: null,
          latest: null,
          lastCheckedAt: null,
          lastError: null,
          lastStatus: 'idle',
          relay: draft.relay,
          paused: draft.paused,
          categoryId: draft.categoryId,
        }
        applyRepos([...reposRef.current, repo])
        try {
          await dbSaveRepo(repo)
          toast.success('Repository added')
        } catch (err) {
          toast.error(err instanceof Error ? err.message : 'Could not save to local storage.')
        }
      }
    },
    [applyRepos, mutateRepo]
  )

  const handleDeleteRepo = useCallback(
    async (id: string) => {
      applyRepos(reposRef.current.filter((r) => r.id !== id))
      if (view.name === 'details' && view.repoId === id) setView({ name: 'main' })
      try {
        await dbDeleteRepo(id)
        toast.success('Repository deleted')
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Could not delete from local storage.')
      }
    },
    [applyRepos, view]
  )

  /* ------------------------------- checking ------------------------------ */

  const checkRepo = useCallback(
    async (id: string) => {
      const repo = reposRef.current.find((r) => r.id === id)
      if (!repo) return
      if (checkingIdsRef.current.has(id)) return // prevent duplicate concurrent checks
      checkingIdsRef.current.add(id)
      setCheckingIds(new Set(checkingIdsRef.current))
      const now = new Date().toISOString()
      try {
        const result = await fetchLatestRelease(repo.url, {
          relay: repo.relay === true,
          scraperApiKey: loadScraperApiKey(),
        })
        if (result === 'empty') {
          await mutateRepo(id, { latest: null, lastCheckedAt: now, lastStatus: 'empty', lastError: null })
        } else {
          await mutateRepo(id, { latest: result, lastCheckedAt: now, lastStatus: 'ok', lastError: null })
        }
      } catch (err) {
        await mutateRepo(id, {
          lastCheckedAt: now,
          lastStatus: 'error',
          lastError: err instanceof Error ? err.message : String(err),
        })
      } finally {
        checkingIdsRef.current.delete(id)
        setCheckingIds(new Set(checkingIdsRef.current))
      }
    },
    [mutateRepo]
  )

  /**
   * Bulk check (from the active tab's button — All, Uncategorized, or a
   * category). One bulk run at a time; per-repo checks already in flight are
   * skipped and left to finish. Always resets its own state and announces
   * the outcome with a toast.
   */
  const checkMany = useCallback(
    async (ids: string[], scopeKey?: string) => {
      if (bulkRef.current) return
      // Paused repos never join a bulk run, even if a stale caller passes them.
      const targets = ids.filter((id) => {
        const repo = reposRef.current.find((r) => r.id === id)
        return repo !== undefined && repo.paused !== true
      })
      if (targets.length === 0) return
      bulkRef.current = true
      setBulkScopeKey(scopeKey ?? null)
      const runnable = targets.filter((id) => !checkingIdsRef.current.has(id))
      setBulkIds(new Set(runnable))
      try {
        await Promise.allSettled(runnable.map((id) => checkRepo(id)))
      } finally {
        // Reset unconditionally — a stuck spinner here was exactly the old
        // "Checking all repositories…" bug.
        bulkRef.current = false
        setBulkIds(new Set())
        setBulkScopeKey(null)
      }

      // Completion pop-up with a short summary of this run.
      const checked = runnable
        .map((id) => reposRef.current.find((r) => r.id === id))
        .filter((r): r is TrackedRepo => Boolean(r))
      if (checked.length === 0) return
      const failed = checked.filter((r) => r.lastStatus === 'error').length
      const withNew = checked.filter(isPending).length
      const noun = checked.length === 1 ? 'repository' : 'repositories'
      if (failed === checked.length) {
        toast.error(`Update check failed for all ${checked.length} ${noun}`)
      } else if (withNew > 0) {
        const message = `${withNew} ${withNew === 1 ? 'repository has' : 'repositories have'} new releases${
          failed > 0 ? ` · ${failed} ${failed === 1 ? 'check' : 'checks'} failed` : ''
        }`
        if (failed > 0) toast.warning(message)
        else toast.success(message)
      } else {
        const message = `All releases up to date${
          failed > 0 ? ` · ${failed} ${failed === 1 ? 'check' : 'checks'} failed` : ''
        }`
        if (failed > 0) toast.warning(message)
        else toast.success(message)
      }
    },
    [checkRepo]
  )

  const markSeen = useCallback(
    (id: string) => {
      const repo = reposRef.current.find((r) => r.id === id)
      if (!repo?.latest) return
      void mutateRepo(id, {
        acknowledged: {
          releaseId: repo.latest.releaseId,
          tag: repo.latest.tag,
          title: repo.latest.title,
          publishedAt: repo.latest.publishedAt,
        },
      })
      toast.success(`Marked ${repo.latest.tag} as seen`)
    },
    [mutateRepo]
  )

  /** Toggle per-repo tracking on/off; paused state is kept across reloads. */
  const togglePaused = useCallback(
    (id: string) => {
      const repo = reposRef.current.find((r) => r.id === id)
      if (!repo) return
      const paused = repo.paused !== true
      void mutateRepo(id, { paused })
      toast.success(paused ? `Tracking paused for ${repo.name}` : `Tracking resumed for ${repo.name}`)
    },
    [mutateRepo]
  )

  /* ------------------------------ categories ----------------------------- */

  const handleSaveCategory = useCallback(
    async (draft: CategoryDraft) => {
      // Defense in depth against double-submits: the form validates too,
      // but state may not have re-rendered between two rapid saves.
      const duplicate = categoriesRef.current.find(
        (c) => c.id !== draft.id && c.name.toLowerCase() === draft.name.trim().toLowerCase()
      )
      if (duplicate) {
        toast.error(`A category named "${duplicate.name}" already exists.`)
        return
      }
      const existing = categoriesRef.current.find((c) => c.id === draft.id)
      const category: Category = existing
        ? { ...existing, name: draft.name, color: draft.color }
        : { id: draft.id, name: draft.name, color: draft.color, createdAt: Date.now() }
      applyCategories(
        existing
          ? categoriesRef.current.map((c) => (c.id === draft.id ? category : c))
          : [...categoriesRef.current, category]
      )
      try {
        await dbSaveCategory(category)
        toast.success(existing ? 'Category updated' : 'Category added')
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Could not save to local storage.')
      }
    },
    [applyCategories]
  )

  const handleDeleteCategory = useCallback(
    async (id: string) => {
      const affected = reposRef.current.filter((r) => r.categoryId === id)
      // Repos survive deletion — they simply become uncategorized.
      const nextRepos = reposRef.current.map((r) =>
        r.categoryId === id ? { ...r, categoryId: null } : r
      )
      applyRepos(nextRepos)
      applyCategories(categoriesRef.current.filter((c) => c.id !== id))
      try {
        await Promise.allSettled(affected.map((r) => dbSaveRepo({ ...r, categoryId: null })))
        await dbDeleteCategory(id)
        toast.success(
          affected.length > 0
            ? `Category deleted — ${affected.length} ${
                affected.length === 1 ? 'repository is' : 'repositories are'
              } now uncategorized`
            : 'Category deleted'
        )
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Could not delete from local storage.')
      }
    },
    [applyCategories, applyRepos]
  )

  /* --------------------------- import / export --------------------------- */

  const exportConfig = useCallback(() => {
    const categoryById = new Map(categoriesRef.current.map((c) => [c.id, c]))
    const config: ExportConfig = {
      version: 1,
      exportedAt: new Date().toISOString(),
      ...(categoriesRef.current.length > 0
        ? {
            categories: categoriesRef.current.map((c) => ({
              name: c.name,
              color: c.color,
            })),
          }
        : {}),
      repositories: reposRef.current.map((r) => {
        const catName = r.categoryId ? (categoryById.get(r.categoryId)?.name ?? null) : null
        return {
          name: r.name,
          url: r.url,
          lastAcknowledgedVersion: r.acknowledged?.tag ?? null,
          lastAcknowledgedReleaseId: r.acknowledged?.releaseId ?? null,
          lastAcknowledgedTitle: r.acknowledged?.title ?? null,
          lastAcknowledgedPublishedAt: r.acknowledged?.publishedAt ?? null,
          ...(r.relay ? { relay: true } : {}),
          ...(r.paused ? { paused: true } : {}),
          category: catName,
        }
      }),
    }
    const blob = new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `emutrack-config-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
    toast.success('Configuration exported')
  }, [])

  const onImportFile = useCallback(async (file: File) => {
    let text: string
    try {
      text = await file.text()
    } catch {
      toast.error('Could not read the selected file.')
      return
    }
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      toast.error('The file is not valid JSON.')
      return
    }
    const parsed = validateImportFile(json)
    if (!parsed.ok) {
      toast.error(parsed.error)
      return
    }
    setImportMode('merge')
    setPendingImport({ repos: parsed.repos, categories: parsed.categories })
  }, [])

  const applyImport = useCallback(
    async (mode: 'merge' | 'replace') => {
      if (!pendingImport) return
      try {
        // Resolve categories first: merge keeps existing ones (matched by
        // name — existing colors win), replace rebuilds them from the file.
        let nextCategories = categoriesRef.current
        if (mode === 'replace') {
          nextCategories = pendingImport.categories.map((c, i) => ({
            id: newId(),
            name: c.name,
            color: c.color,
            createdAt: Date.now() + i, // keep file order stable
          }))
        } else {
          const byName = new Map(nextCategories.map((c) => [c.name.toLowerCase(), c]))
          const additions: Category[] = []
          for (const c of pendingImport.categories) {
            const key = c.name.toLowerCase()
            if (!byName.has(key)) {
              const created: Category = {
                id: newId(),
                name: c.name,
                color: c.color,
                createdAt: Date.now() + additions.length,
              }
              byName.set(key, created)
              additions.push(created)
            }
          }
          if (additions.length > 0) {
            nextCategories = [...nextCategories, ...additions]
            await replaceAllCategories(nextCategories)
          }
        }
        const categoryIdByName = new Map(nextCategories.map((c) => [c.name.toLowerCase(), c.id]))
        const resolveCategory = (name: string | null | undefined): string | null =>
          name ? (categoryIdByName.get(name.toLowerCase()) ?? null) : null

        if (mode === 'replace') {
          const next = pendingImport.repos.map((e) => repoFromExport(e, resolveCategory(e.category)))
          await replaceAllCategories(nextCategories)
          await replaceAllRepos(next)
          applyCategories(nextCategories)
          applyRepos(next)
          toast.success(
            `Configuration replaced (${next.length} ${next.length === 1 ? 'repository' : 'repositories'})`
          )
        } else {
          const merged = [...reposRef.current]
          const keys = new Set(merged.map((r) => repoKey(r.url)).filter((k): k is string => k !== null))
          let added = 0
          let skipped = 0
          for (const e of pendingImport.repos) {
            const key = repoKey(e.url)
            if (key && keys.has(key)) {
              skipped += 1
              continue
            }
            if (key) keys.add(key)
            merged.push(repoFromExport(e, resolveCategory(e.category)))
            added += 1
          }
          await replaceAllRepos(merged)
          applyCategories(nextCategories)
          applyRepos(merged)
          toast.success(
            added > 0
              ? `Added ${added} ${added === 1 ? 'repository' : 'repositories'}${skipped > 0 ? `, skipped ${skipped} duplicate${skipped === 1 ? '' : 's'}` : ''}`
              : 'Nothing new to import (all duplicates)'
          )
        }
      } catch (err) {
        // Failed import leaves the current configuration untouched.
        toast.error(err instanceof Error ? err.message : 'Import failed; configuration unchanged.')
      } finally {
        setPendingImport(null)
      }
    },
    [applyCategories, applyRepos, pendingImport]
  )

  /* -------------------------------- render ------------------------------- */

  const detailsRepo = view.name === 'details' ? repos.find((r) => r.id === view.repoId) : undefined
  const effectiveView: View = view.name === 'details' && !detailsRepo ? { name: 'main' } : view

  return (
    <>
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        aria-hidden
        tabIndex={-1}
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void onImportFile(file)
        }}
      />

      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4">
        <header className="flex items-center justify-between gap-2 border-b py-3">
          <button
            type="button"
            className="flex min-w-0 items-center gap-2 rounded-md focus-visible:outline-2 focus-visible:outline-ring"
            onClick={() => setView({ name: 'main' })}
            aria-label="EmuTrack home"
          >
            <img src="./icon-192.png" alt="EmuTrack logo" className="h-8 w-8 rounded-lg" />
            <span className="text-lg font-semibold tracking-tight">EmuTrack</span>
          </button>
          <div className="flex items-center gap-1">
            <ThemeToggle />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" aria-label="Manage repositories and categories">
                  <Database className="h-5 w-5" aria-hidden />
                  <span className="hidden sm:inline">Manage</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => setView({ name: 'repos' })}>
                  <Database className="h-4 w-4" aria-hidden />
                  Repos
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => setView({ name: 'categories' })}>
                  <Tags className="h-4 w-4" aria-hidden />
                  Categories
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setView({ name: 'settings' })}
              aria-label="Open settings"
            >
              <EllipsisVertical className="h-5 w-5" aria-hidden />
            </Button>
          </div>
        </header>

        <main className="flex-1">
          {loadError ? (
            <div className="py-10 text-center text-sm text-destructive" role="alert">
              {loadError}
            </div>
          ) : effectiveView.name === 'main' ? (
            <MainScreen
              repos={repos}
              categories={categories}
              loaded={loaded}
              bulkIds={bulkIds}
              bulkScopeKey={bulkScopeKey}
              checkingIds={checkingIds}
              onCheckMany={(ids, scopeKey) => void checkMany(ids, scopeKey)}
              onCheckRepo={(id) => void checkRepo(id)}
              onMarkSeen={markSeen}
              onTogglePaused={togglePaused}
              onOpenDetails={(id) => setView({ name: 'details', repoId: id })}
              onManageRepos={() => setView({ name: 'repos' })}
            />
          ) : effectiveView.name === 'repos' ? (
            <ReposScreen
              repos={repos}
              categories={categories}
              onBack={() => setView({ name: 'main' })}
              onSave={handleSaveRepo}
              onDelete={handleDeleteRepo}
            />
          ) : effectiveView.name === 'categories' ? (
            <CategoriesScreen
              categories={categories}
              repos={repos}
              onBack={() => setView({ name: 'main' })}
              onSave={handleSaveCategory}
              onDelete={handleDeleteCategory}
            />
          ) : effectiveView.name === 'settings' ? (
            <SettingsScreen
              onBack={() => setView({ name: 'main' })}
              onExport={() => exportConfig()}
              onImport={() => fileInputRef.current?.click()}
            />
          ) : (
            detailsRepo && (
              <DetailsScreen
                repo={detailsRepo}
                category={categories.find((c) => c.id === detailsRepo.categoryId) ?? null}
                checking={checkingIds.has(detailsRepo.id)}
                onBack={() => setView({ name: 'main' })}
                onCheck={(id) => void checkRepo(id)}
                onMarkSeen={markSeen}
              />
            )
          )}
        </main>
      </div>

      <footer className="mt-auto border-t px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 text-center text-xs text-muted-foreground">
        EmuTrack · All data stays on this device · No notifications, no background checks
      </footer>

      {/* Import dialog */}
      <Dialog open={pendingImport !== null} onOpenChange={(open) => !open && setPendingImport(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Import configuration</DialogTitle>
            <DialogDescription>
              Found {pendingImport?.repos.length ?? 0}{' '}
              {pendingImport?.repos.length === 1 ? 'repository' : 'repositories'} in the selected file.
            </DialogDescription>
          </DialogHeader>
          <RadioGroup value={importMode} onValueChange={(v) => setImportMode(v as 'merge' | 'replace')}>
            <div className="flex items-start gap-3">
              <RadioGroupItem value="merge" id="import-mode-merge" className="mt-0.5" />
              <div className="grid gap-1">
                <Label htmlFor="import-mode-merge" className="font-medium">
                  Merge
                </Label>
                <p className="text-sm text-muted-foreground">
                  Add repositories that do not exist yet (duplicates by URL are skipped). Keeps
                  current data.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <RadioGroupItem value="replace" id="import-mode-replace" className="mt-0.5" />
              <div className="grid gap-1">
                <Label htmlFor="import-mode-replace" className="font-medium">
                  Replace
                </Label>
                <p className="text-sm text-muted-foreground">
                  Remove all current repositories and import the file contents instead.
                </p>
              </div>
            </div>
          </RadioGroup>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPendingImport(null)}>
              Cancel
            </Button>
            <Button onClick={() => void applyImport(importMode)}>
              {importMode === 'merge' ? 'Merge' : 'Replace'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Toaster position="top-center" richColors closeButton />
    </>
  )
}
