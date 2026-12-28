import * as Crypto from 'expo-crypto'
import Constants from 'expo-constants'
import { Platform } from 'react-native'

export const APP_NAME = 'AIB Camera'
export const BRAND_NAME = 'OpenAIB'
export const BRAND_URL = 'https://openaib.io/'

type Extra = {
  privacyPolicyUrl?: string
  termsOfUseUrl?: string
  userGuideUrl?: string
}

function extra(): Extra {
  return (Constants.expoConfig?.extra ?? {}) as Extra
}

export function privacyPolicyUrl(): string {
  return extra().privacyPolicyUrl ?? 'https://openaib.io/camera/privacy'
}

export function termsOfUseUrl(): string {
  return extra().termsOfUseUrl ?? 'https://openaib.io/camera/terms'
}

export function userGuideUrl(): string {
  return extra().userGuideUrl ?? 'https://openaib.io/camera/guide'
}

export const WEATHER_CREDIT_URL = 'https://open-meteo.com/'

export function appVersionLabel(): string {
  const version =
    Constants.expoConfig?.version ?? Constants.nativeAppVersion ?? '1.0.0'
  const build =
    Platform.OS === 'ios'
      ? (Constants.expoConfig?.ios?.buildNumber ?? Constants.nativeBuildVersion)
      : Platform.OS === 'android'
        ? (Constants.expoConfig?.android?.versionCode?.toString() ??
          Constants.nativeBuildVersion)
        : null
  return build ? `${version} (${build})` : version
}

export function newCaptureId(): string {
  return Crypto.randomUUID()
}
