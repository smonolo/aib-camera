import * as Sharing from 'expo-sharing'
import { Platform, Share } from 'react-native'

import { softTry } from './soft'

type ShareFileOptions = {
  mimeType: string
  dialogTitle: string
  uti: string
  title?: string
}

async function sharingAvailable(): Promise<boolean> {
  return softTry(
    'Sharing availability check failed',
    () => Sharing.isAvailableAsync(),
    false
  )
}

export async function shareFile(
  uri: string,
  options: ShareFileOptions
): Promise<void> {
  if (Platform.OS !== 'ios' || (await sharingAvailable())) {
    await Sharing.shareAsync(uri, {
      mimeType: options.mimeType,
      dialogTitle: options.dialogTitle,
      UTI: options.uti,
    })
    return
  }

  await Share.share({
    url: uri,
    title: options.title ?? options.dialogTitle,
  })
}
