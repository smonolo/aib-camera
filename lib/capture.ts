import {
  compositeStampOntoPhoto,
  type CompositeStampOptions,
} from './composite'
import { newCaptureId } from './config'
import { writeCaptureExif } from './exif'
import { buildEffectiveGeoSnapshot, getGeoSourceState } from './geo-source'
import { captureGeoSnapshot, emptyGeoSnapshot } from './location'
import {
  PhotosPermissionDeniedError,
  deleteLocalPhotoFiles,
  deleteMediaLibraryAssets,
  saveToAibAlbum,
} from './media'
import { persistRawPhoto } from './persist-photo'
import { softVoid, warn } from './soft'
import { buildStampContent } from './stamp'
import { recordCapture, setCaptureMediaAssetId } from './storage'
import type { CaptureRecord, GeoSnapshot, StampSettings } from './types'
import { getSharedGeoSnapshot } from './use-live-geo'
import { getCachedWindSync } from './wind'

function withCachedWind(snap: GeoSnapshot): GeoSnapshot {
  if (snap.lat == null || snap.lon == null) {
    return { ...snap, wind: null }
  }
  return { ...snap, wind: getCachedWindSync(snap.lat, snap.lon) }
}

export async function resolveCaptureGeo(): Promise<GeoSnapshot> {
  try {
    const { mode, sticky } = getGeoSourceState()
    const takenAt = new Date()
    let live = { ...getSharedGeoSnapshot(), takenAt }

    if (
      (mode !== 'target' || sticky == null) &&
      (live.lat == null || live.lon == null)
    ) {
      live = {
        ...(await captureGeoSnapshot({
          headingHint: live.heading,
          positionTimeoutMs: 1500,
        })),
        takenAt,
      }
    }

    return withCachedWind(buildEffectiveGeoSnapshot(live, mode, sticky))
  } catch (error) {
    warn('Capture geo fallback', error)
    return emptyGeoSnapshot()
  }
}

async function stampOrPersistRaw(
  photoUri: string,
  snap: GeoSnapshot,
  settings: StampSettings,
  stampOptions?: CompositeStampOptions,
  onStampFailed?: () => void
): Promise<string> {
  try {
    return await compositeStampOntoPhoto(
      photoUri,
      buildStampContent(snap, settings),
      settings,
      stampOptions
    )
  } catch (error) {
    warn('Stamp composite failed; keeping unstamped photo', error)
    const uri = await persistRawPhoto(photoUri)
    onStampFailed?.()
    return uri
  }
}

function queueAlbumSave(
  captureId: string,
  uri: string,
  onAlbumPermissionDenied?: () => void
): void {
  void saveToAibAlbum(uri)
    .then(async assetId => {
      const linked = await setCaptureMediaAssetId(captureId, assetId)
      if (linked == null) {
        await deleteMediaLibraryAssets([assetId])
      }
    })
    .catch(error => {
      warn('Photos album save failed', error)
      if (error instanceof PhotosPermissionDeniedError) {
        onAlbumPermissionDenied?.()
      }
    })
}

export type FinalizeCaptureOptions = {
  onAlbumPermissionDenied?: () => void
  onStampFailed?: () => void
}

export async function finalizeCapture(
  photoUri: string,
  snap: GeoSnapshot,
  settings: StampSettings,
  stampOptions?: CompositeStampOptions,
  options?: FinalizeCaptureOptions
): Promise<CaptureRecord> {
  const stampedUri = await stampOrPersistRaw(
    photoUri,
    snap,
    settings,
    stampOptions,
    options?.onStampFailed
  )

  if (photoUri && photoUri !== stampedUri) {
    void deleteLocalPhotoFiles([photoUri])
  }

  const captureId = newCaptureId()
  const record: CaptureRecord = {
    id: captureId,
    uri: stampedUri,
    mediaLibraryAssetId: null,
    takenAt: snap.takenAt.toISOString(),
    lat: snap.lat,
    lon: snap.lon,
    accuracy: snap.accuracy,
    altitude: snap.altitude,
    heading: snap.heading,
    address: snap.address,
    customText: settings.customLines,
    stampConfigSnapshot: settings,
  }

  await softVoid('EXIF step failed', () =>
    writeCaptureExif(stampedUri, snap, {
      captureId,
      customLines: settings.customLines,
    })
  )

  await softVoid('Capture log/gallery persist failed', () =>
    recordCapture(record)
  )

  queueAlbumSave(captureId, stampedUri, options?.onAlbumPermissionDenied)

  return record
}
