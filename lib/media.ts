import { File } from 'expo-file-system'
import {
  Album,
  Asset,
  getPermissionsAsync,
  requestPermissionsAsync,
} from 'expo-media-library'
import { Platform } from 'react-native'

import { APP_NAME } from './config'
import { t } from './i18n'
import { shareFile } from './share'
import { logRejected, softTry, warn } from './soft'
import { loadCaptures, removeCaptures } from './storage'
import type { CaptureRecord } from './types'
import { uniqueStrings } from './util'

const ALBUM_NAME = APP_NAME
export const PHOTO_GRANULAR = ['photo'] as const

async function ensureMediaLibraryPermission(
  writeOnly: boolean
): Promise<boolean> {
  return softTry(
    'Media library permission check failed',
    async () => {
      const current = await getPermissionsAsync(writeOnly, [...PHOTO_GRANULAR])
      if (current.granted) return true
      if (current.canAskAgain === false) return false
      const requested = await requestPermissionsAsync(writeOnly, [
        ...PHOTO_GRANULAR,
      ])
      return requested.granted
    },
    false
  )
}

export async function ensurePhotosLibraryPermission(): Promise<boolean> {
  return ensureMediaLibraryPermission(false)
}

export class PhotosPermissionDeniedError extends Error {
  constructor() {
    super(t().media.permissionDenied)
    this.name = 'PhotosPermissionDeniedError'
  }
}

export class PhotosDeleteIncompleteError extends Error {
  constructor() {
    super(t().media.deleteIncomplete)
    this.name = 'PhotosDeleteIncompleteError'
  }
}

export async function saveToAibAlbum(uri: string): Promise<string> {
  const granted = await ensureMediaLibraryPermission(false)
  if (!granted) {
    throw new PhotosPermissionDeniedError()
  }

  try {
    const existing = await Album.get(ALBUM_NAME)
    if (existing) {
      const asset = await Asset.create(uri, existing)
      return asset.id
    }
  } catch {}

  const asset = await Asset.create(uri)
  try {
    await Album.create(ALBUM_NAME, [asset], true)
  } catch (error) {
    warn('Photos album creation failed', error)
  }
  return asset.id
}

async function isAssetInLibrary(id: string): Promise<boolean> {
  try {
    const asset = new Asset(id)
    if (Platform.OS === 'android') {
      return new File(await asset.getUri()).exists
    }
    await asset.getFilename()
    return true
  } catch {
    return false
  }
}

export async function deleteMediaLibraryAssets(
  assetIds: Array<string | null | undefined>
): Promise<string[]> {
  const unique = uniqueStrings(assetIds)
  if (unique.length === 0) return []

  const granted = await ensureMediaLibraryPermission(false)
  if (!granted) throw new PhotosPermissionDeniedError()

  try {
    await Asset.delete(unique.map(id => new Asset(id)))
  } catch (error) {
    warn('Media library delete failed', error)
  }

  const present = await Promise.all(unique.map(isAssetInLibrary))
  return unique.filter((_, index) => present[index])
}

export async function deleteLocalPhotoFiles(
  uris: Array<string | null | undefined>
): Promise<void> {
  for (const uri of uniqueStrings(uris)) {
    try {
      const file = new File(uri)
      if (file.exists) file.delete()
    } catch (error) {
      warn('Local photo delete failed', error)
    }
  }
}

export async function deleteCaptures(ids: string[]): Promise<CaptureRecord[]> {
  if (ids.length === 0) return loadCaptures()

  const remove = new Set(ids)
  const existing = await loadCaptures()
  const doomed = existing.filter(item => remove.has(item.id))
  if (doomed.length === 0) return existing

  const remaining = new Set(
    await deleteMediaLibraryAssets(doomed.map(item => item.mediaLibraryAssetId))
  )
  const removable = doomed.filter(
    item =>
      item.mediaLibraryAssetId == null ||
      !remaining.has(item.mediaLibraryAssetId)
  )

  logRejected(
    'deleteCaptures step failed',
    await Promise.allSettled([
      deleteLocalPhotoFiles(removable.map(item => item.uri)),
      removeCaptures(removable.map(item => item.id)),
    ])
  )

  if (removable.length < doomed.length) throw new PhotosDeleteIncompleteError()
  return loadCaptures()
}

export async function shareCaptures(items: CaptureRecord[]): Promise<void> {
  return sharePhotos(items.map(item => item.uri))
}

export async function sharePhotos(uris: string[]): Promise<void> {
  const copy = t()
  const unique = uniqueStrings(uris)
  if (unique.length === 0) return

  try {
    for (const uri of unique) {
      await shareFile(uri, {
        mimeType: 'image/jpeg',
        dialogTitle: copy.media.shareDialogTitle,
        uti: 'public.jpeg',
        title: copy.media.shareTitle,
      })
    }
  } catch (error) {
    warn('sharePhotos failed', error)
    throw error
  }
}
