import * as Location from 'expo-location'

import { haversineMeters } from './geo-math'
import { softTry, warn } from './soft'
import { findNearestGeocodeCache, upsertGeocodeCacheEntry } from './storage'
import type { GeoSnapshot } from './types'

const GEOCODE_CELL_DECIMALS = 3
const GEOCODE_CACHE_RADIUS_M = 2500
const GEOCODE_REFRESH_MIN_M = 600
const GEOCODE_TIMEOUT_MS = 2000
const CAPTURE_POSITION_TIMEOUT_MS = 2000
const LAST_KNOWN_MAX_AGE_MS = 5 * 60 * 1000
const GEOCODE_RETRY_MS = 30_000
const HEADING_TIMEOUT_MS = 800
const MIN_HEADING_ACCURACY = 1
const HEADING_SMOOTH_ALPHA = 0.28

let lastGeocodeKey = ''
let lastGeocodeAddress: string | null = null
let lastGeocodeLat: number | null = null
let lastGeocodeLon: number | null = null
let lastGeocodeExpiresAt = Number.POSITIVE_INFINITY
let smoothedHeading: number | null = null
let headingOrientationOffset = 0

export function resetGeocodeMemory(): void {
  lastGeocodeKey = ''
  lastGeocodeAddress = null
  lastGeocodeLat = null
  lastGeocodeLon = null
  lastGeocodeExpiresAt = Number.POSITIVE_INFINITY
  smoothedHeading = null
  headingOrientationOffset = 0
}

function rememberGeocode(
  key: string,
  address: string | null,
  latitude: number,
  longitude: number,
  expiresAt = Number.POSITIVE_INFINITY
): void {
  lastGeocodeKey = key
  lastGeocodeAddress = address
  lastGeocodeLat = latitude
  lastGeocodeLon = longitude
  lastGeocodeExpiresAt = expiresAt
}

function stickyGeocodeAddress(
  latitude: number,
  longitude: number
): string | null | undefined {
  if (
    lastGeocodeLat == null ||
    lastGeocodeLon == null ||
    lastGeocodeAddress == null
  ) {
    return undefined
  }
  const moved = haversineMeters(
    latitude,
    longitude,
    lastGeocodeLat,
    lastGeocodeLon
  )
  if (moved < GEOCODE_REFRESH_MIN_M) {
    return lastGeocodeAddress
  }
  return undefined
}

export function emptyGeoSnapshot(
  takenAt: Date = new Date(),
  heading: number | null = null
): GeoSnapshot {
  return {
    lat: null,
    lon: null,
    accuracy: null,
    altitude: null,
    heading,
    address: null,
    takenAt,
  }
}

export async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label = 'timeout'
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(label)), ms)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export async function hasForegroundLocationPermission(): Promise<boolean> {
  return softTry(
    'Location permission check failed',
    async () => (await Location.getForegroundPermissionsAsync()).granted,
    false
  )
}

export async function ensureForegroundLocationPermission(): Promise<boolean> {
  return softTry(
    'Location permission request failed',
    async () => {
      const current = await Location.getForegroundPermissionsAsync()
      if (current.granted) return true
      if (!current.canAskAgain) return false
      return (await Location.requestForegroundPermissionsAsync()).granted
    },
    false
  )
}

export function geocodeCellKey(latitude: number, longitude: number): string {
  return `${latitude.toFixed(GEOCODE_CELL_DECIMALS)},${longitude.toFixed(GEOCODE_CELL_DECIMALS)}`
}

export function formatGeocodeAddress(
  parts: Location.LocationGeocodedAddress
): string {
  const streetBits = [parts.street, parts.streetNumber]
    .filter(Boolean)
    .join(' ')
  const name =
    parts.name && parts.name !== streetBits && parts.name !== parts.street
      ? parts.name
      : null

  const localityBits = [parts.district, parts.city, parts.subregion].filter(
    Boolean
  )
  const uniqueLocality = [...new Set(localityBits.map(bit => String(bit)))]

  const bits: string[] = []
  if (name && !uniqueLocality.includes(name)) bits.push(name)
  bits.push(...uniqueLocality)

  if (streetBits) bits.push(streetBits)

  if (parts.region && !uniqueLocality.includes(parts.region)) {
    bits.push(parts.region)
  }

  return bits.filter(bit => bit && String(bit).trim().length > 0).join(' · ')
}

export function headingFromLocationHeading(
  heading: Location.LocationHeadingObject
): number | null {
  if (
    typeof heading.accuracy === 'number' &&
    heading.accuracy < MIN_HEADING_ACCURACY
  ) {
    return null
  }
  if (
    typeof heading.trueHeading === 'number' &&
    Number.isFinite(heading.trueHeading) &&
    heading.trueHeading >= 0
  ) {
    return normalizeHeadingDegrees(heading.trueHeading)
  }
  if (
    typeof heading.magHeading === 'number' &&
    Number.isFinite(heading.magHeading) &&
    heading.magHeading >= 0
  ) {
    return normalizeHeadingDegrees(heading.magHeading)
  }
  return null
}

export function seedSmoothedHeading(heading: number | null): void {
  if (heading == null || !Number.isFinite(heading)) {
    smoothedHeading = null
    return
  }
  smoothedHeading = normalizeHeadingDegrees(heading)
}

export function normalizeHeadingDegrees(value: number): number {
  const wrapped = ((value % 360) + 360) % 360
  return Math.round(wrapped)
}

export type HeadingScreenOrientation =
  | 'portrait'
  | 'portrait-down'
  | 'landscape-left'
  | 'landscape-right'
  | 'unknown'

export const HEADING_SCREEN_ORIENTATION = {
  UNKNOWN: 0,
  PORTRAIT_UP: 1,
  PORTRAIT_DOWN: 2,
  LANDSCAPE_LEFT: 3,
  LANDSCAPE_RIGHT: 4,
} as const

export function headingOrientationOffsetDegrees(
  orientation: HeadingScreenOrientation
): number {
  switch (orientation) {
    case 'landscape-left':
      return -90
    case 'landscape-right':
      return 90
    case 'portrait-down':
      return 180
    case 'portrait':
    case 'unknown':
    default:
      return 0
  }
}

export function headingOffsetForScreenOrientation(orientation: number): number {
  switch (orientation) {
    case HEADING_SCREEN_ORIENTATION.LANDSCAPE_LEFT:
      return headingOrientationOffsetDegrees('landscape-left')
    case HEADING_SCREEN_ORIENTATION.LANDSCAPE_RIGHT:
      return headingOrientationOffsetDegrees('landscape-right')
    case HEADING_SCREEN_ORIENTATION.PORTRAIT_DOWN:
      return headingOrientationOffsetDegrees('portrait-down')
    case HEADING_SCREEN_ORIENTATION.PORTRAIT_UP:
      return headingOrientationOffsetDegrees('portrait')
    default:
      return headingOrientationOffsetDegrees('unknown')
  }
}

export function getHeadingOrientationOffset(): number {
  return headingOrientationOffset
}

export function setHeadingOrientationOffset(offset: number): number | null {
  if (headingOrientationOffset === offset) return smoothedHeading
  const delta = offset - headingOrientationOffset
  headingOrientationOffset = offset
  if (smoothedHeading != null) {
    smoothedHeading = normalizeHeadingDegrees(smoothedHeading + delta)
  }
  return smoothedHeading
}

export function orientHeadingDegrees(
  heading: number,
  offset = headingOrientationOffset
): number {
  return normalizeHeadingDegrees(heading + offset)
}

export function smoothHeadingDegrees(
  next: number,
  previous: number | null,
  alpha = HEADING_SMOOTH_ALPHA
): number {
  const target = ((next % 360) + 360) % 360
  if (previous == null || !Number.isFinite(previous)) {
    return normalizeHeadingDegrees(target)
  }
  const delta = ((target - previous + 540) % 360) - 180
  return normalizeHeadingDegrees(previous + alpha * delta)
}

export function updateSmoothedHeading(
  heading: Location.LocationHeadingObject
): number | null {
  const sample = headingFromLocationHeading(heading)
  if (sample == null) {
    return smoothedHeading
  }
  const oriented = orientHeadingDegrees(sample)
  smoothedHeading = smoothHeadingDegrees(oriented, smoothedHeading)
  return smoothedHeading
}

export async function reverseGeocodeCoords(
  latitude: number,
  longitude: number
): Promise<string | null> {
  const sticky = stickyGeocodeAddress(latitude, longitude)
  if (sticky !== undefined) return sticky
  return (
    (await fetchGeocodeAddress(latitude, longitude)) ??
    (await cachedGeocodeAddress(latitude, longitude))
  )
}

async function fetchGeocodeAddress(
  latitude: number,
  longitude: number
): Promise<string | null> {
  try {
    const results = await withTimeout(
      Location.reverseGeocodeAsync({ latitude, longitude }),
      GEOCODE_TIMEOUT_MS,
      'geocode-timeout'
    )
    const first = results[0]
    const address = first ? formatGeocodeAddress(first) : null
    if (!address) return null
    void upsertGeocodeCacheEntry({
      key: geocodeCellKey(latitude, longitude),
      address,
      lat: latitude,
      lon: longitude,
    })
    return address
  } catch {
    return null
  }
}

async function cachedGeocodeAddress(
  latitude: number,
  longitude: number
): Promise<string | null> {
  try {
    const cached = await findNearestGeocodeCache(
      latitude,
      longitude,
      GEOCODE_CACHE_RADIUS_M
    )
    return cached?.address ?? null
  } catch {
    return null
  }
}

async function reverseGeocodeSafe(
  latitude: number,
  longitude: number
): Promise<string | null> {
  const key = geocodeCellKey(latitude, longitude)
  if (Date.now() < lastGeocodeExpiresAt) {
    if (key === lastGeocodeKey) return lastGeocodeAddress
    const sticky = stickyGeocodeAddress(latitude, longitude)
    if (sticky !== undefined) {
      lastGeocodeKey = key
      return sticky
    }
  }

  const fetched = await fetchGeocodeAddress(latitude, longitude)
  if (fetched != null) {
    rememberGeocode(key, fetched, latitude, longitude)
    return fetched
  }

  const cached = await cachedGeocodeAddress(latitude, longitude)
  rememberGeocode(
    key,
    cached,
    latitude,
    longitude,
    Date.now() + GEOCODE_RETRY_MS
  )
  return cached
}

type CaptureGeoOptions = {
  headingHint?: number | null
  positionTimeoutMs?: number
  skipHeadingFetch?: boolean
}

export async function captureGeoSnapshot(
  headingHintOrOptions?: number | null | CaptureGeoOptions
): Promise<GeoSnapshot> {
  const options: CaptureGeoOptions =
    headingHintOrOptions != null && typeof headingHintOrOptions === 'object'
      ? headingHintOrOptions
      : { headingHint: headingHintOrOptions ?? null }

  const takenAt = new Date()
  const headingHint = options.headingHint ?? null
  const positionTimeoutMs =
    options.positionTimeoutMs ?? CAPTURE_POSITION_TIMEOUT_MS

  const granted = await hasForegroundLocationPermission()
  if (!granted) {
    return emptyGeoSnapshot(takenAt, headingHint)
  }

  try {
    const position = await withTimeout(
      Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
        mayShowUserSettingsDialog: false,
      }),
      positionTimeoutMs,
      'position-timeout'
    ).catch(async () => {
      const last = await withTimeout(
        Location.getLastKnownPositionAsync({ maxAge: LAST_KNOWN_MAX_AGE_MS }),
        HEADING_TIMEOUT_MS,
        'last-known-timeout'
      )
      if (!last) throw new Error('position-unavailable')
      return last
    })

    const { latitude, longitude, accuracy, altitude } = position.coords
    const address = await reverseGeocodeSafe(latitude, longitude)

    let heading = headingHint
    if (heading == null && !options.skipHeadingFetch) {
      try {
        const headingSample = await withTimeout(
          Location.getHeadingAsync(),
          HEADING_TIMEOUT_MS,
          'heading-timeout'
        )
        const sample = headingFromLocationHeading(headingSample)
        heading = sample == null ? null : orientHeadingDegrees(sample)
      } catch {
        heading = null
      }
    }
    if (heading != null && Number.isFinite(heading)) {
      seedSmoothedHeading(heading)
    } else if (heading != null) {
      heading = null
    }

    return {
      lat: latitude,
      lon: longitude,
      accuracy: accuracy ?? null,
      altitude: altitude ?? null,
      heading,
      address,
      takenAt,
    }
  } catch {
    return emptyGeoSnapshot(takenAt, headingHint)
  }
}

const WATCH_OPTIONS: Location.LocationOptions = {
  accuracy: Location.Accuracy.High,
  distanceInterval: 5,
  timeInterval: 3000,
}

export async function watchPosition(
  onUpdate: (
    geo: Pick<GeoSnapshot, 'lat' | 'lon' | 'accuracy' | 'altitude' | 'address'>
  ) => void,
  options?: { allowSettingsDialog?: boolean }
): Promise<Location.LocationSubscription | null> {
  const granted = await hasForegroundLocationPermission()
  if (!granted) return null

  let sequence = 0
  const onPosition = (position: Location.LocationObject) => {
    const { latitude, longitude, accuracy, altitude } = position.coords
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return
    const current = ++sequence
    const fix = {
      lat: latitude,
      lon: longitude,
      accuracy: accuracy ?? null,
      altitude: altitude ?? null,
    }
    const known = stickyGeocodeAddress(latitude, longitude) ?? null
    onUpdate({ ...fix, address: known })
    void reverseGeocodeSafe(latitude, longitude).then(address => {
      if (current !== sequence || address === known) return
      onUpdate({ ...fix, address })
    })
  }

  if (options?.allowSettingsDialog) {
    try {
      return await Location.watchPositionAsync(WATCH_OPTIONS, onPosition)
    } catch (error) {
      warn('Location settings not satisfied; using GPS only', error)
    }
  }

  return softTry(
    'Position watch failed',
    () =>
      Location.watchPositionAsync(
        { ...WATCH_OPTIONS, mayShowUserSettingsDialog: false },
        onPosition
      ),
    null
  )
}

export async function watchHeading(
  onUpdate: (heading: number | null) => void
): Promise<Location.LocationSubscription | null> {
  const granted = await hasForegroundLocationPermission()
  if (!granted) return null

  try {
    return await Location.watchHeadingAsync(heading => {
      onUpdate(updateSmoothedHeading(heading))
    })
  } catch {
    return null
  }
}
