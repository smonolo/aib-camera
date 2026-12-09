const mockSetColorScheme = jest.fn()

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock')
)

jest.mock('nativewind', () => ({
  colorScheme: {
    set: (...args: unknown[]) => mockSetColorScheme(...args),
  },
}))

jest.mock('expo-router', () => {
  const fonts = {
    regular: { fontFamily: 'System', fontWeight: '400' },
    medium: { fontFamily: 'System', fontWeight: '500' },
    bold: { fontFamily: 'System', fontWeight: '700' },
    heavy: { fontFamily: 'System', fontWeight: '800' },
  }
  const colors = {
    primary: '#000',
    background: '#fff',
    card: '#fff',
    text: '#000',
    border: '#ccc',
    notification: '#f00',
  }
  return {
    DarkTheme: { dark: true, colors: { ...colors }, fonts },
    DefaultTheme: { dark: false, colors: { ...colors }, fonts },
  }
})

import AsyncStorage from '@react-native-async-storage/async-storage'

import {
  getThemePreference,
  hydrateThemePreference,
  navigationTheme,
  normalizeThemePreference,
  palette,
  resetThemePreferenceForTests,
  setThemePreference,
  subscribeThemePreference,
  THEME_STORAGE_KEY,
} from '@/lib/theme'

beforeEach(async () => {
  resetThemePreferenceForTests()
  mockSetColorScheme.mockClear()
  await AsyncStorage.clear()
})

describe('navigationTheme', () => {
  it('selects dark theme for dark scheme', () => {
    const theme = navigationTheme('dark')
    expect(theme.dark).toBe(true)
    expect(theme.colors.background).toBe(palette.dark.canvas)
  })

  it('defaults to light for other values', () => {
    expect(navigationTheme('light').dark).toBe(false)
    expect(navigationTheme(null).dark).toBe(false)
    expect(navigationTheme(undefined).colors.background).toBe(
      palette.light.canvas
    )
  })
})

describe('theme preference', () => {
  it('normalizes unknown values to system', () => {
    expect(normalizeThemePreference('light')).toBe('light')
    expect(normalizeThemePreference('dark')).toBe('dark')
    expect(normalizeThemePreference('system')).toBe('system')
    expect(normalizeThemePreference('sepia')).toBe('system')
    expect(normalizeThemePreference(null)).toBe('system')
  })

  it('defaults to system and persists/hydrates light and dark', async () => {
    expect(getThemePreference()).toBe('system')

    await setThemePreference('dark')
    expect(getThemePreference()).toBe('dark')
    expect(mockSetColorScheme).toHaveBeenCalledWith('dark')
    expect(await AsyncStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')

    resetThemePreferenceForTests()
    expect(getThemePreference()).toBe('system')

    await hydrateThemePreference()
    expect(getThemePreference()).toBe('dark')
    expect(mockSetColorScheme).toHaveBeenCalledWith('dark')
  })

  it('notifies subscribers and resets to system', async () => {
    const listener = jest.fn()
    const unsubscribe = subscribeThemePreference(listener)

    await setThemePreference('light')
    await setThemePreference('system')
    unsubscribe()
    await setThemePreference('dark')

    expect(listener).toHaveBeenCalledTimes(2)
    expect(mockSetColorScheme).toHaveBeenNthCalledWith(1, 'light')
    expect(mockSetColorScheme).toHaveBeenNthCalledWith(2, 'system')
  })
})
