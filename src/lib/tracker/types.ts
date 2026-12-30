/**
 * Shared data model for the EmuTrack release tracker.
 * All data lives on-device (IndexedDB); nothing is synced anywhere.
 */

/** The release the user has acknowledged with "Mark as seen". */
export interface AckRecord {
  /** Stable release identifier when the source provides one (GitHub release id). */
  releaseId: string | null
  /** Tag of the acknowledged release (e.g. "v1.2.0"). */
  tag: string
  title: string | null
  publishedAt: string | null
}

export interface AssetInfo {
  name: string
  url: string
  /** Size in bytes when the source provides it. */
  size: number | null
}

export interface ReleaseInfo {
  releaseId: string | null
  tag: string
  title: string | null
  publishedAt: string | null
  htmlUrl: string
  notes: string | null
  prerelease: boolean
  assets: AssetInfo[]
  /** Which retrieval method produced this release. */
  fetchedVia: 'api' | 'html'
  /** ISO timestamp of when this release was fetched. */
  fetchedAt: string
}

export type CheckStatus = 'idle' | 'ok' | 'empty' | 'error'

/** A user-defined grouping for repositories (name + accent color). */
export interface Category {
  id: string
  /** Trimmed, unique (case-insensitive) display name. */
  name: string
  /** Hex color like "#22c55e" picked in the color picker. */
  color: string
  /** Creation timestamp — keeps tab order stable (creation order). */
  createdAt: number
}

export interface TrackedRepo {
  id: string
  name: string
  /** Release page URL as entered by the user. */
  url: string
  acknowledged: AckRecord | null
  /** Last successfully detected release (cache from the most recent check). */
  latest: ReleaseInfo | null
  lastCheckedAt: string | null
  lastError: string | null
  lastStatus: CheckStatus
  /**
   * Opt-in fallback for servers that block browser access (no CORS
   * headers): route lookups through ScraperAPI using the device-local API
   * key (see settings.ts). Requests then pass through a keyed third-party
   * service and consume API credits, so this is off unless the user
   * enables it. Field name kept from earlier versions for data
   * compatibility; the UI presents it as "Fetch via ScraperAPI".
   */
  relay?: boolean
  /** Optional category grouping; null/undefined means uncategorized. */
  categoryId?: string | null
  /**
   * Tracking disabled by the user: excluded from bulk checks and pending
   * counts, but all data (acknowledged, latest, errors) is kept so resuming
   * restores the previous state. Absent/undefined means actively tracked.
   */
  paused?: boolean
}

/** JSON backup schema (spec version 1 — extended additively with categories). */
export interface ExportConfig {
  version: 1
  exportedAt: string
  /** Optional since v1 files predate categories; v1 readers ignore unknown fields. */
  categories?: ExportedCategory[]
  repositories: ExportedRepo[]
}

export interface ExportedCategory {
  name: string
  color: string
}

export interface ExportedRepo {
  name: string
  url: string
  lastAcknowledgedVersion: string | null
  lastAcknowledgedReleaseId?: string | null
  lastAcknowledgedTitle?: string | null
  lastAcknowledgedPublishedAt?: string | null
  /** Optional device-local preference, carried along additively (v1 readers ignore unknown fields).
   *  Legacy name for the "Fetch via ScraperAPI" toggle. */
  relay?: boolean
  /** Category this repo belongs to, referenced by name; null/absent = uncategorized. */
  category?: string | null
  /** True when tracking is disabled for this repo; absent = actively tracked (additive v1 field). */
  paused?: boolean
}

/** A release is pending when its identity differs from the last acknowledged one. */
export function isPending(repo: TrackedRepo): boolean {
  if (!repo.latest) return false
  const ack = repo.acknowledged
  if (!ack) return true
  if (repo.latest.releaseId && ack.releaseId) {
    return repo.latest.releaseId !== ack.releaseId
  }
  return repo.latest.tag !== ack.tag
}

/**
 * Pending state surfaced in the main list: paused repos are silenced (no
 * badges, borders, counts, or "Mark as seen") until the user resumes them.
 * The details screen always shows the unfiltered isPending() state.
 */
export function isPendingVisible(repo: TrackedRepo): boolean {
  return repo.paused !== true && isPending(repo)
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}
