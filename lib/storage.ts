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

let capturesCache: CaptureRecord[] | null = null
let auditLogCache: AuditLogEntry[] | null = null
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
  for (const filename of [CAPTURES_FILE, AUDIT_LOG_FILE]) {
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

function normalizeAuditLogEntry(
  raw: Partial<AuditLogEntry>
): AuditLogEntry | null {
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

function normalizeCaptureRecord(
  raw: Partial<CaptureRecord> & Pick<CaptureRecord, 'id' | 'uri' | 'takenAt'>
): CaptureRecord {
  return {
    id: raw.id,
    uri: raw.uri,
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

async function writeDocumentJson(
  filename: string,
  json: string
): Promise<boolean> {
  const file = documentJsonFile(filename)
  if (!file || typeof file.write !== 'function') return false
  try {
    if (typeof file.create === 'function') {
      file.create({ overwrite: true })
    }
    await file.write(json)
    return Boolean(file.exists)
  } catch {
    return false
  }
}

async function readPersistentJsonArray(
  filename: string,
  legacyKey: string
): Promise<unknown[] | null> {
  const file = documentJsonFile(filename)
  if (file && file.exists && typeof file.text === 'function') {
    try {
      const raw = await file.text()
      if (raw) {
        const parsed = JSON.parse(raw) as unknown
        if (Array.isArray(parsed)) return parsed
      }
    } catch {}
  }

  const legacy = await readJsonArray(legacyKey)
  if (legacy != null) {
    const migrated = await writeDocumentJson(filename, JSON.stringify(legacy))
    if (migrated) {
      void AsyncStorage.removeItem(legacyKey).catch(() => {})
    }
  }
  return legacy
}

async function writePersistentJsonArray(
  filename: string,
  legacyKey: string,
  items: unknown[],
  label: string
): Promise<void> {
  const json = JSON.stringify(items)
  if (await writeDocumentJson(filename, json)) {
    return
  }
  try {
    await AsyncStorage.setItem(legacyKey, json)
  } catch (error) {
    warn(label, error)
  }
}

export async function loadCaptures(): Promise<CaptureRecord[]> {
  if (capturesCache) return capturesCache

  const parsed = await readPersistentJsonArray(CAPTURES_FILE, CAPTURES_KEY)
  capturesCache =
    parsed == null
      ? []
      : sortByTakenAtDesc(
          parsed
            .filter(item => !isLegacyVideoRecord(item))
            .map(item =>
              normalizeCaptureRecord(
                item as Partial<CaptureRecord> &
                  Pick<CaptureRecord, 'id' | 'uri' | 'takenAt'>
              )
            )
        )
  return capturesCache
}

async function saveCaptures(captures: CaptureRecord[]): Promise<void> {
  capturesCache = sortByTakenAtDesc(captures)
  await writePersistentJsonArray(
    CAPTURES_FILE,
    CAPTURES_KEY,
    capturesCache,
    'Captures save failed'
  )
}

export async function addCapture(
  record: CaptureRecord
): Promise<CaptureRecord[]> {
  const existing = await loadCaptures()
  const next = [record, ...existing]
  await saveCaptures(next)
  return next
}

export async function removeCaptures(ids: string[]): Promise<CaptureRecord[]> {
  if (ids.length === 0) return loadCaptures()
  const remove = new Set(ids)
  const existing = await loadCaptures()
  const next = existing.filter(item => !remove.has(item.id))
  await saveCaptures(next)
  return next
}

export async function setCaptureMediaAssetId(
  id: string,
  mediaLibraryAssetId: string
): Promise<CaptureRecord | null> {
  const existing = await loadCaptures()
  const index = existing.findIndex(item => item.id === id)
  if (index < 0) return null

  const current = existing[index]!
  const nextRecord: CaptureRecord = {
    ...current,
    mediaLibraryAssetId,
  }
  const next = [...existing]
  next[index] = nextRecord
  await saveCaptures(next)
  return nextRecord
}

export async function getCapture(id: string): Promise<CaptureRecord | null> {
  const existing = await loadCaptures()
  return existing.find(item => item.id === id) ?? null
}

export async function getLatestCapture(): Promise<CaptureRecord | null> {
  const existing = await loadCaptures()
  return existing[0] ?? null
}

export async function loadAuditLog(): Promise<AuditLogEntry[]> {
  if (auditLogCache) return auditLogCache

  const parsed = await readPersistentJsonArray(AUDIT_LOG_FILE, AUDIT_LOG_KEY)
  auditLogCache =
    parsed == null
      ? []
      : sortByTakenAtDesc(
          (parsed as Partial<AuditLogEntry>[])
            .map(normalizeAuditLogEntry)
            .filter((entry): entry is AuditLogEntry => entry != null)
        )
  return auditLogCache
}

async function saveAuditLog(entries: AuditLogEntry[]): Promise<void> {
  auditLogCache = sortByTakenAtDesc(entries)
  await writePersistentJsonArray(
    AUDIT_LOG_FILE,
    AUDIT_LOG_KEY,
    auditLogCache,
    'Audit log save failed'
  )
}

export async function appendAuditLogEntry(
  entry: AuditLogEntry
): Promise<AuditLogEntry[]> {
  const existing = await loadAuditLog()
  if (existing.some(item => item.id === entry.id)) return existing
  const next = [entry, ...existing]
  await saveAuditLog(next)
  return next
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
