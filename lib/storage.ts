import AsyncStorage from '@react-native-async-storage/async-storage'
import { File, Paths } from 'expo-file-system'

import { haversineMeters } from './geo-math'
import { resetInstallIdCache } from './install-id'
import { logRejected, warn } from './soft'
import {
  DEFAULT_STAMP_SETTINGS,
  normalizeStampSettings,
  type AuditLogEntry,
  type CaptureRecord,
  type StampSettings,
} from './types'
import { createSerialQueue } from './util'

const SETTINGS_KEY = 'aib-camera.settings.v1'
const CAPTURES_KEY = 'aib-camera.captures.v1'
const CAPTURES_FILE = 'aib-captures.v1.json'
const AUDIT_LOG_KEY = 'aib-camera.audit-log.v1'
const AUDIT_LOG_FILE = 'aib-audit-log.v1.json'
const GEOCODE_CACHE_KEY = 'aib-camera.geocode-cache.v1'
const GEOCODE_CACHE_MAX = 80
const WIND_CACHE_KEY = 'aib-camera.wind-cache.v1'
const WIND_CACHE_MAX = 80

type GeocodeCacheEntry = {
  key: string
  address: string
  lat: number
  lon: number
  savedAt: number
}

type WindCacheEntry = {
  key: string
  speedKmh: number
  directionDeg: number
  fetchedAt: number
  lat: number
  lon: number
  savedAt: number
}

let capturesCache: Promise<CaptureRecord[]> | null = null
let auditLogCache: Promise<AuditLogEntry[]> | null = null
const enqueueCaptures = createSerialQueue()
const enqueueAuditLog = createSerialQueue()
let geocodeCacheMemory: GeocodeCacheEntry[] | null = null
let windCacheMemory: WindCacheEntry[] | null = null

export function resetStorageCaches(): void {
  capturesCache = null
  auditLogCache = null
  geocodeCacheMemory = null
  windCacheMemory = null
  resetInstallIdCache()
}

export function clearStorageFilesForTests(): void {
  for (const filename of [
    CAPTURES_FILE,
    AUDIT_LOG_FILE,
    pendingFilename(CAPTURES_FILE),
    pendingFilename(AUDIT_LOG_FILE),
  ]) {
    const file = documentJsonFile(filename)
    try {
      if (file?.exists && typeof file.delete === 'function') {
        file.delete()
      }
    } catch {}
  }
}

function sortByTakenAtDesc<T extends { id?: string; takenAt: string }>(
  items: T[]
): T[] {
  return [...items].sort((a, b) => {
    const aMs = Date.parse(a.takenAt)
    const bMs = Date.parse(b.takenAt)
    const safeA = Number.isFinite(aMs) ? aMs : 0
    const safeB = Number.isFinite(bMs) ? bMs : 0
    const delta = safeB - safeA
    if (delta !== 0) return delta
    const idA = a.id ?? ''
    const idB = b.id ?? ''
    return idA < idB ? 1 : idA > idB ? -1 : 0
  })
}

function normalizeAuditLogEntry(item: unknown): AuditLogEntry | null {
  if (item == null || typeof item !== 'object') return null
  const raw = item as Partial<AuditLogEntry>
  if (typeof raw.id !== 'string' || !raw.id.trim()) return null
  if (typeof raw.takenAt !== 'string' || !raw.takenAt.trim()) return null
  return {
    id: raw.id,
    takenAt: raw.takenAt,
    lat: typeof raw.lat === 'number' ? raw.lat : null,
    lon: typeof raw.lon === 'number' ? raw.lon : null,
  }
}

function isLegacyVideoRecord(raw: unknown): boolean {
  return (
    raw != null &&
    typeof raw === 'object' &&
    (raw as { kind?: unknown }).kind === 'video'
  )
}

function rebaseCaptureUri(uri: string): string {
  const filename = /\/Documents\/captures\/([^/]+)$/.exec(uri)?.[1]
  if (!filename) return uri
  try {
    return new File(Paths.document, 'captures', decodeURIComponent(filename))
      .uri
  } catch {
    return uri
  }
}

function normalizeCaptureRecord(item: unknown): CaptureRecord | null {
  if (item == null || typeof item !== 'object') return null
  const raw = item as Partial<CaptureRecord>
  if (typeof raw.id !== 'string' || !raw.id) return null
  if (typeof raw.uri !== 'string' || !raw.uri) return null
  if (typeof raw.takenAt !== 'string') return null
  return {
    id: raw.id,
    uri: rebaseCaptureUri(raw.uri),
    mediaLibraryAssetId:
      typeof raw.mediaLibraryAssetId === 'string' && raw.mediaLibraryAssetId
        ? raw.mediaLibraryAssetId
        : null,
    takenAt: raw.takenAt,
    lat: typeof raw.lat === 'number' ? raw.lat : null,
    lon: typeof raw.lon === 'number' ? raw.lon : null,
    accuracy: typeof raw.accuracy === 'number' ? raw.accuracy : null,
    altitude: typeof raw.altitude === 'number' ? raw.altitude : null,
    heading: typeof raw.heading === 'number' ? raw.heading : null,
    address: typeof raw.address === 'string' ? raw.address : null,
    customText: Array.isArray(raw.customText)
      ? raw.customText.filter(
          (line): line is string => typeof line === 'string'
        )
      : [],
    stampConfigSnapshot: normalizeStampSettings(raw.stampConfigSnapshot),
  }
}

async function readJsonArray(key: string): Promise<unknown[] | null> {
  try {
    const raw = await AsyncStorage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

export async function loadStampSettings(): Promise<StampSettings> {
  try {
    const raw = await AsyncStorage.getItem(SETTINGS_KEY)
    if (!raw) return DEFAULT_STAMP_SETTINGS
    return normalizeStampSettings(JSON.parse(raw) as Partial<StampSettings>)
  } catch {
    return DEFAULT_STAMP_SETTINGS
  }
}

export async function saveStampSettings(
  settings: StampSettings
): Promise<void> {
  try {
    await AsyncStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify(normalizeStampSettings(settings))
    )
  } catch (error) {
    warn('Stamp settings save failed', error)
  }
}

function documentJsonFile(filename: string): File | null {
  try {
    if (!Paths?.document) return null
    return new File(Paths.document, filename)
  } catch {
    return null
  }
}

function pendingFilename(filename: string): string {
  return `${filename}.tmp`
}

async function writeDocumentJson(
  filename: string,
  json: string
): Promise<boolean> {
  const target = documentJsonFile(filename)
  const pending = documentJsonFile(pendingFilename(filename))
  if (!target || !pending) return false
  try {
    pending.create({ overwrite: true })
    await pending.write(json)
    await pending.move(target, { overwrite: true })
    return true
  } catch (error) {
    warn(`Write ${filename} failed`, error)
    return false
  }
}

async function readDocumentJson(filename: string): Promise<unknown[] | null> {
  const file = documentJsonFile(filename)
  try {
    if (!file?.exists) return null
    const parsed = JSON.parse(await file.text()) as unknown
    return Array.isArray(parsed) ? parsed : null
  } catch (error) {
    warn(`Read ${filename} failed`, error)
    return null
  }
}

async function preserveUnreadableFile(filename: string): Promise<void> {
  const file = documentJsonFile(filename)
  const backup = documentJsonFile(`${filename}.unreadable-${Date.now()}`)
  try {
    if (file?.exists && backup) await file.copy(backup)
  } catch (error) {
    warn(`Preserve ${filename} failed`, error)
  }
}

async function readPersistentJsonArray(
  filename: string,
  legacyKey: string
): Promise<unknown[]> {
  let stored = await readDocumentJson(filename)
  if (stored == null) {
    await preserveUnreadableFile(filename)
    stored = await readDocumentJson(pendingFilename(filename))
  }

  const legacy = await readJsonArray(legacyKey)
  if (legacy == null) return stored ?? []

  const merged = [...legacy, ...(stored ?? [])]
  if (await writeDocumentJson(filename, JSON.stringify(merged))) {
    void AsyncStorage.removeItem(legacyKey).catch(() => {})
  }
  return merged
}

async function writePersistentJsonArray(
  filename: string,
  legacyKey: string,
  items: unknown[],
  label: string
): Promise<void> {
  const json = JSON.stringify(items)
  if (await writeDocumentJson(filename, json)) return
  try {
    await AsyncStorage.setItem(legacyKey, json)
  } catch (error) {
    warn(label, error)
  }
}

function normalizeList<T extends { id: string; takenAt: string }>(
  items: unknown[],
  normalize: (item: unknown) => T | null
): T[] {
  const byId = new Map<string, T>()
  for (const item of items) {
    const record = normalize(item)
    if (record && !byId.has(record.id)) byId.set(record.id, record)
  }
  return sortByTakenAtDesc([...byId.values()])
}

export function loadCaptures(): Promise<CaptureRecord[]> {
  capturesCache ??= readPersistentJsonArray(CAPTURES_FILE, CAPTURES_KEY).then(
    items =>
      normalizeList(
        items.filter(item => !isLegacyVideoRecord(item)),
        normalizeCaptureRecord
      )
  )
  return capturesCache
}

function updateCaptures(
  change: (existing: CaptureRecord[]) => CaptureRecord[]
): Promise<CaptureRecord[]> {
  return enqueueCaptures(async () => {
    const existing = await loadCaptures()
    const changed = change(existing)
    if (changed === existing) return existing
    const next = sortByTakenAtDesc(changed)
    capturesCache = Promise.resolve(next)
    await writePersistentJsonArray(
      CAPTURES_FILE,
      CAPTURES_KEY,
      next,
      'Captures save failed'
    )
    return next
  })
}

export function addCapture(record: CaptureRecord): Promise<CaptureRecord[]> {
  return updateCaptures(existing => [record, ...existing])
}

export async function removeCaptures(ids: string[]): Promise<CaptureRecord[]> {
  if (ids.length === 0) return loadCaptures()
  const remove = new Set(ids)
  return updateCaptures(existing =>
    existing.filter(item => !remove.has(item.id))
  )
}

export async function setCaptureMediaAssetId(
  id: string,
  mediaLibraryAssetId: string
): Promise<CaptureRecord | null> {
  const next = await updateCaptures(existing =>
    existing.some(item => item.id === id)
      ? existing.map(item =>
          item.id === id ? { ...item, mediaLibraryAssetId } : item
        )
      : existing
  )
  return next.find(item => item.id === id) ?? null
}

export async function getCapture(id: string): Promise<CaptureRecord | null> {
  const existing = await loadCaptures()
  return existing.find(item => item.id === id) ?? null
}

export async function getLatestCapture(): Promise<CaptureRecord | null> {
  const existing = await loadCaptures()
  return existing[0] ?? null
}

export function loadAuditLog(): Promise<AuditLogEntry[]> {
  auditLogCache ??= readPersistentJsonArray(AUDIT_LOG_FILE, AUDIT_LOG_KEY).then(
    items => normalizeList(items, normalizeAuditLogEntry)
  )
  return auditLogCache
}

export function appendAuditLogEntry(
  entry: AuditLogEntry
): Promise<AuditLogEntry[]> {
  return enqueueAuditLog(async () => {
    const existing = await loadAuditLog()
    if (existing.some(item => item.id === entry.id)) return existing
    const next = sortByTakenAtDesc([entry, ...existing])
    auditLogCache = Promise.resolve(next)
    await writePersistentJsonArray(
      AUDIT_LOG_FILE,
      AUDIT_LOG_KEY,
      next,
      'Audit log save failed'
    )
    return next
  })
}

export async function recordCapture(record: CaptureRecord): Promise<void> {
  logRejected(
    'recordCapture step failed',
    await Promise.allSettled([
      appendAuditLogEntry({
        id: record.id,
        takenAt: record.takenAt,
        lat: record.lat,
        lon: record.lon,
      }),
      addCapture(record),
    ])
  )
}

async function loadGeocodeCache(): Promise<GeocodeCacheEntry[]> {
  if (geocodeCacheMemory) return geocodeCacheMemory

  const parsed = await readJsonArray(GEOCODE_CACHE_KEY)
  geocodeCacheMemory = parsed == null ? [] : (parsed as GeocodeCacheEntry[])
  return geocodeCacheMemory
}

async function saveGeocodeCache(entries: GeocodeCacheEntry[]): Promise<void> {
  geocodeCacheMemory = entries
  try {
    await AsyncStorage.setItem(GEOCODE_CACHE_KEY, JSON.stringify(entries))
  } catch (error) {
    warn('Geocode cache save failed', error)
  }
}

export async function upsertGeocodeCacheEntry(
  entry: Omit<GeocodeCacheEntry, 'savedAt'> & { savedAt?: number }
): Promise<void> {
  const list = await loadGeocodeCache()
  const nextEntry: GeocodeCacheEntry = {
    ...entry,
    savedAt: entry.savedAt ?? Date.now(),
  }
  const without = list.filter(item => item.key !== nextEntry.key)
  const next = [nextEntry, ...without]
    .sort((a, b) => b.savedAt - a.savedAt)
    .slice(0, GEOCODE_CACHE_MAX)
  await saveGeocodeCache(next)
}

export async function findNearestGeocodeCache(
  lat: number,
  lon: number,
  maxMeters: number
): Promise<GeocodeCacheEntry | null> {
  const list = await loadGeocodeCache()
  if (list.length === 0) return null

  let best: GeocodeCacheEntry | null = null
  let bestDistance = Number.POSITIVE_INFINITY

  for (const entry of list) {
    const distance = haversineMeters(lat, lon, entry.lat, entry.lon)
    if (distance < bestDistance && distance <= maxMeters) {
      best = entry
      bestDistance = distance
    }
  }

  return best
}

async function loadWindCache(): Promise<WindCacheEntry[]> {
  if (windCacheMemory) return windCacheMemory

  const parsed = await readJsonArray(WIND_CACHE_KEY)
  windCacheMemory = parsed == null ? [] : (parsed as WindCacheEntry[])
  return windCacheMemory
}

async function saveWindCache(entries: WindCacheEntry[]): Promise<void> {
  windCacheMemory = entries
  try {
    await AsyncStorage.setItem(WIND_CACHE_KEY, JSON.stringify(entries))
  } catch (error) {
    warn('Wind cache save failed', error)
  }
}

export async function upsertWindCacheEntry(
  entry: Omit<WindCacheEntry, 'savedAt'> & { savedAt?: number }
): Promise<void> {
  const list = await loadWindCache()
  const nextEntry: WindCacheEntry = {
    ...entry,
    savedAt: entry.savedAt ?? Date.now(),
  }
  const without = list.filter(item => item.key !== nextEntry.key)
  const next = [nextEntry, ...without]
    .sort((a, b) => b.savedAt - a.savedAt)
    .slice(0, WIND_CACHE_MAX)
  await saveWindCache(next)
}

export async function findNearestWindCache(
  lat: number,
  lon: number,
  maxMeters: number
): Promise<WindCacheEntry | null> {
  const list = await loadWindCache()
  if (list.length === 0) return null

  let best: WindCacheEntry | null = null
  let bestDistance = Number.POSITIVE_INFINITY

  for (const entry of list) {
    const distance = haversineMeters(lat, lon, entry.lat, entry.lon)
    if (distance < bestDistance && distance <= maxMeters) {
      best = entry
      bestDistance = distance
    }
  }

  return best
}
