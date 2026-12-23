import { useEffect, useState } from 'react'
import { AppState } from 'react-native'

import {
  captureGeoSnapshot,
  emptyGeoSnapshot,
  ensureForegroundLocationPermission,
  getHeadingOrientationOffset,
  normalizeHeadingDegrees,
  setHeadingOrientationOffset,
  watchHeading,
  watchPosition,
} from './location'
import { warn } from './soft'
import type { GeoSnapshot } from './types'

type Subscription = { remove: () => void }

type Listener = (geo: GeoSnapshot) => void

type PositionUpdate = Pick<
  GeoSnapshot,
  'lat' | 'lon' | 'accuracy' | 'altitude' | 'address'
>

let sharedGeo: GeoSnapshot = emptyGeoSnapshot()
let listeners = new Set<Listener>()
let refCount = 0
let positionSub: Subscription | null = null
let headingSub: Subscription | null = null
let appStateSub: Subscription | null = null
let startGeneration = 0
let starting = false
let resolveInitialLocationPrompt: (() => void) | null = null
let initialLocationPromptPromise = new Promise<void>(resolve => {
  resolveInitialLocationPrompt = resolve
})

function settleInitialLocationPrompt() {
  if (!resolveInitialLocationPrompt) return
  const resolve = resolveInitialLocationPrompt
  resolveInitialLocationPrompt = null
  resolve()
}

export function waitForInitialLocationPermission(): Promise<void> {
  return initialLocationPromptPromise
}

function notify(next: GeoSnapshot) {
  sharedGeo = next
  for (const listener of listeners) {
    listener(next)
  }
}

export function mergeHeadingUpdate(
  current: GeoSnapshot,
  heading: number | null
): GeoSnapshot {
  const nextHeading =
    heading != null && Number.isFinite(heading) ? heading : current.heading
  return {
    ...current,
    heading: nextHeading,
    takenAt: current.takenAt,
  }
}

export function mergePositionUpdate(
  current: GeoSnapshot,
  update: PositionUpdate,
  takenAt: Date = new Date()
): GeoSnapshot | null {
  if (
    typeof update.lat !== 'number' ||
    typeof update.lon !== 'number' ||
    !Number.isFinite(update.lat) ||
    !Number.isFinite(update.lon)
  ) {
    return null
  }
  return {
    ...current,
    ...update,
    takenAt,
  }
}

async function adoptSubscription(
  generation: number,
  pending: Promise<Subscription | null>,
  assign: (subscription: Subscription | null) => void
): Promise<void> {
  const subscription = await pending
  if (generation === startGeneration) assign(subscription)
  else subscription?.remove()
}

function subscribePosition(
  generation: number,
  allowSettingsDialog: boolean
): Promise<void> {
  return adoptSubscription(
    generation,
    watchPosition(
      update => {
        if (generation !== startGeneration) return
        const next = mergePositionUpdate(sharedGeo, update)
        if (next) notify(next)
      },
      { allowSettingsDialog }
    ),
    subscription => {
      positionSub = subscription
    }
  )
}

function subscribeHeading(generation: number): Promise<void> {
  return adoptSubscription(
    generation,
    watchHeading(heading => {
      if (generation !== startGeneration) return
      const next = mergeHeadingUpdate(sharedGeo, heading)
      if (next.heading !== sharedGeo.heading) notify(next)
    }),
    subscription => {
      headingSub = subscription
    }
  )
}

async function seedPosition(generation: number): Promise<void> {
  const snap = await captureGeoSnapshot({
    headingHint: sharedGeo.heading,
    positionTimeoutMs: 5000,
    skipHeadingFetch: true,
  })
  if (generation !== startGeneration || snap.lat == null) return
  if (sharedGeo.lat != null) return
  notify({ ...snap, heading: sharedGeo.heading ?? snap.heading })
}

async function startShared(): Promise<void> {
  const generation = ++startGeneration
  starting = true
  try {
    const granted = await ensureForegroundLocationPermission().finally(
      settleInitialLocationPrompt
    )
    if (!granted || generation !== startGeneration) return
    await Promise.all([
      subscribeHeading(generation),
      subscribePosition(generation, true),
      seedPosition(generation),
    ])
  } catch (error) {
    warn('Live geo start failed; continuing without GPS', error)
  } finally {
    if (generation === startGeneration) starting = false
  }
}

export async function resumeLiveGeo(): Promise<void> {
  if (refCount === 0 || starting) return
  if (positionSub && headingSub) return
  const generation = startGeneration
  starting = true
  try {
    await Promise.all([
      headingSub ? null : subscribeHeading(generation),
      positionSub ? null : subscribePosition(generation, false),
    ])
  } catch (error) {
    warn('Live geo resume failed', error)
  } finally {
    if (generation === startGeneration) starting = false
  }
}

function watchAppState() {
  appStateSub ??= AppState.addEventListener('change', state => {
    if (state === 'active') void resumeLiveGeo()
  })
}

function stopShared() {
  appStateSub?.remove()
  appStateSub = null
  startGeneration += 1
  starting = false
  positionSub?.remove()
  positionSub = null
  headingSub?.remove()
  headingSub = null
}

export function getSharedGeoSnapshot(): GeoSnapshot {
  return sharedGeo
}

export function applyHeadingOrientationOffset(offset: number): void {
  const previousOffset = getHeadingOrientationOffset()
  const delta = offset - previousOffset
  const heading = setHeadingOrientationOffset(offset)
  if (heading != null && Number.isFinite(heading)) {
    notify(mergeHeadingUpdate(sharedGeo, heading))
    return
  }
  if (
    delta === 0 ||
    sharedGeo.heading == null ||
    !Number.isFinite(sharedGeo.heading)
  ) {
    return
  }
  notify(
    mergeHeadingUpdate(
      sharedGeo,
      normalizeHeadingDegrees(sharedGeo.heading + delta)
    )
  )
}

export function resetLiveGeoForTests(next?: GeoSnapshot): void {
  stopShared()
  sharedGeo = next ?? emptyGeoSnapshot()
  listeners = new Set()
  refCount = 0
  initialLocationPromptPromise = new Promise<void>(resolve => {
    resolveInitialLocationPrompt = resolve
  })
}

export function useLiveGeoSnapshot(): GeoSnapshot {
  const [geo, setGeo] = useState<GeoSnapshot>(sharedGeo)

  useEffect(() => {
    listeners.add(setGeo)
    refCount += 1

    if (refCount === 1) {
      watchAppState()
      void startShared()
    } else {
      setGeo(sharedGeo)
    }

    return () => {
      listeners.delete(setGeo)
      refCount -= 1
      if (refCount === 0) {
        stopShared()
      }
    }
  }, [])

  return geo
}
