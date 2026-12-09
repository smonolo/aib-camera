import AsyncStorage from '@react-native-async-storage/async-storage'
import { DarkTheme, DefaultTheme, type Theme } from 'expo-router'
import { colorScheme } from 'nativewind'
import { useEffect, useState } from 'react'
import {
  Appearance,
  useColorScheme as useSystemColorScheme,
} from 'react-native'

import { fonts } from './fonts'
import { softTry, softVoid } from './soft'

export type AppColorScheme = 'light' | 'dark'
export type ThemePreference = 'system' | 'light' | 'dark'

export const THEME_STORAGE_KEY = 'aib-camera.theme.v1'

let currentThemePreference: ThemePreference = 'system'
let themeHydrated = false
let themeHydratePromise: Promise<void> | null = null
const themeListeners = new Set<() => void>()

export function normalizeThemePreference(value: unknown): ThemePreference {
  if (value === 'light' || value === 'dark' || value === 'system') {
    return value
  }
  return 'system'
}

function notifyThemeListeners() {
  for (const listener of themeListeners) {
    listener()
  }
}

function applyColorScheme(preference: ThemePreference) {
  try {
    colorScheme.set(preference)
  } catch {}
}

export function getThemePreference(): ThemePreference {
  return currentThemePreference
}

export function subscribeThemePreference(listener: () => void): () => void {
  themeListeners.add(listener)
  return () => {
    themeListeners.delete(listener)
  }
}

export async function hydrateThemePreference(): Promise<void> {
  if (themeHydrated) return
  if (themeHydratePromise) return themeHydratePromise

  themeHydratePromise = (async () => {
    const loaded = await softTry(
      'Theme load failed',
      async () => AsyncStorage.getItem(THEME_STORAGE_KEY),
      null
    )
    if (loaded != null) {
      const next = normalizeThemePreference(loaded)
      currentThemePreference = next
      applyColorScheme(next)
      notifyThemeListeners()
    }
    themeHydrated = true
  })()

  try {
    await themeHydratePromise
  } finally {
    themeHydratePromise = null
  }
}

export async function setThemePreference(
  preference: ThemePreference
): Promise<void> {
  const next = normalizeThemePreference(preference)
  currentThemePreference = next
  applyColorScheme(next)
  notifyThemeListeners()
  await softVoid('Theme persist failed', () =>
    AsyncStorage.setItem(THEME_STORAGE_KEY, next)
  )
}

export function resetThemePreferenceForTests(): void {
  currentThemePreference = 'system'
  themeHydrated = false
  themeHydratePromise = null
  themeListeners.clear()
}

export function useThemePreference(): {
  preference: ThemePreference
  setPreference: (next: ThemePreference) => Promise<void>
} {
  const [preference, setPreferenceState] =
    useState<ThemePreference>(getThemePreference)

  useEffect(() => {
    setPreferenceState(getThemePreference())
    return subscribeThemePreference(() => {
      setPreferenceState(getThemePreference())
    })
  }, [])

  return {
    preference,
    setPreference: setThemePreference,
  }
}

export function useAppColorScheme(): AppColorScheme {
  const system = useSystemColorScheme()
  const [preference, setPreference] =
    useState<ThemePreference>(getThemePreference)
  const [systemScheme, setSystemScheme] = useState<AppColorScheme>(() =>
    resolveScheme(Appearance.getColorScheme() ?? system)
  )

  useEffect(() => {
    setPreference(getThemePreference())
    return subscribeThemePreference(() => {
      setPreference(getThemePreference())
    })
  }, [])

  useEffect(() => {
    setSystemScheme(resolveScheme(Appearance.getColorScheme() ?? system))
    const sub = Appearance.addChangeListener(({ colorScheme: next }) => {
      setSystemScheme(resolveScheme(next))
    })
    return () => sub?.remove?.()
  }, [system, preference])

  if (preference === 'light' || preference === 'dark') {
    return preference
  }
  return systemScheme
}

function resolveScheme(value: string | null | undefined): AppColorScheme {
  return value === 'dark' ? 'dark' : 'light'
}

export const palette = {
  light: {
    canvas: '#F5F5F5',
    surface: '#FFFFFF',
    surfaceMuted: '#E5E5E5',
    fg: '#171717',
    fgInverse: '#FAFAFA',
    muted: '#525252',
    border: '#E5E5E5',
    borderStrong: '#D4D4D4',
    track: '#E5E5E5',
    trackActive: '#404040',
    trackIdle: '#525252',
    placeholder: '#A3A3A3',
    selection: '#525252',
  },
  dark: {
    canvas: '#111111',
    surface: '#1A1A1A',
    surfaceMuted: '#262626',
    fg: '#FAFAFA',
    fgInverse: '#171717',
    muted: '#A3A3A3',
    border: '#2A2A2A',
    borderStrong: '#525252',
    track: '#262626',
    trackActive: '#404040',
    trackIdle: '#D4D4D4',
    placeholder: '#737373',
    selection: '#A3A3A3',
  },
} as const

export const radii = {
  sm: 12,
  md: 16,
  full: 999,
} as const

export type AppColors = {
  [K in keyof (typeof palette)['light']]: string
}

export function useAppColors(): AppColors {
  const scheme = useAppColorScheme()
  return scheme === 'dark' ? palette.dark : palette.light
}

const lightTheme: Theme = {
  ...DefaultTheme,
  colors: {
    ...DefaultTheme.colors,
    primary: palette.light.trackActive,
    background: palette.light.canvas,
    card: palette.light.surface,
    text: palette.light.fg,
    border: palette.light.border,
    notification: palette.light.muted,
  },
  fonts: {
    ...DefaultTheme.fonts,
    regular: { ...DefaultTheme.fonts.regular, fontFamily: fonts.regular },
    medium: { ...DefaultTheme.fonts.medium, fontFamily: fonts.medium },
    bold: { ...DefaultTheme.fonts.bold, fontFamily: fonts.bold },
    heavy: { ...DefaultTheme.fonts.heavy, fontFamily: fonts.bold },
  },
}

const darkTheme: Theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    primary: '#D4D4D4',
    background: palette.dark.canvas,
    card: palette.dark.surface,
    text: palette.dark.fg,
    border: palette.dark.border,
    notification: palette.dark.muted,
  },
  fonts: {
    ...DarkTheme.fonts,
    regular: { ...DarkTheme.fonts.regular, fontFamily: fonts.regular },
    medium: { ...DarkTheme.fonts.medium, fontFamily: fonts.medium },
    bold: { ...DarkTheme.fonts.bold, fontFamily: fonts.bold },
    heavy: { ...DarkTheme.fonts.heavy, fontFamily: fonts.bold },
  },
}

export function navigationTheme(scheme: string | null | undefined): Theme {
  return scheme === 'dark' ? darkTheme : lightTheme
}
