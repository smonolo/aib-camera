import { TabTrigger, type TabTriggerSlotProps } from 'expo-router/ui'
import { useMemo } from 'react'
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { AppIcon, type AppIconName } from '@/components/AppIcon'
import * as Haptics from '@/lib/haptics'
import { useI18n } from '@/lib/i18n/locale-context'
import { TAB_BAR } from '@/lib/layout'
import { radii, useAppColorScheme, useAppColors } from '@/lib/theme'

type TabDef = {
  name: string
  href: '/' | '/map' | '/gallery' | '/settings'
  label: string
  icon: AppIconName
}

function DockedTabItem({
  isFocused,
  label,
  icon,
  focusedColor,
  mutedColor,
  pillColor,
  rippleColor,
  onPress,
  onLongPress,
}: Omit<TabTriggerSlotProps, 'ref'> & {
  label: string
  icon: AppIconName
  focusedColor: string
  mutedColor: string
  pillColor: string
  rippleColor: string
}) {
  return (
    <Pressable
      onPress={event => {
        if (!isFocused) void Haptics.selectionAsync()
        onPress?.(event)
      }}
      onLongPress={onLongPress}
      android_ripple={{ color: rippleColor, borderless: true, radius: 36 }}
      accessibilityRole="tab"
      accessibilityState={{ selected: !!isFocused }}
      accessibilityLabel={label}
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <View
        style={{
          width: TAB_BAR.pillWidth,
          height: TAB_BAR.pillHeight,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {isFocused ? (
          <View
            style={[
              StyleSheet.absoluteFill,
              { borderRadius: radii.full, backgroundColor: pillColor },
            ]}
          />
        ) : null}
        <AppIcon
          name={icon}
          size={TAB_BAR.iconSize}
          color={isFocused ? focusedColor : mutedColor}
          strokeWidth={isFocused ? 2.25 : 1.75}
        />
      </View>
    </Pressable>
  )
}

export function AppTabBar() {
  const insets = useSafeAreaInsets()
  const { width, height } = useWindowDimensions()
  const landscape = width > height
  const { copy } = useI18n()
  const scheme = useAppColorScheme()
  const colors = useAppColors()
  const isDark = scheme === 'dark'

  const tabs: TabDef[] = useMemo(
    () => [
      {
        name: 'index',
        href: '/',
        label: copy.tabs.camera,
        icon: 'camera',
      },
      {
        name: 'map',
        href: '/map',
        label: copy.tabs.map,
        icon: 'map',
      },
      {
        name: 'gallery',
        href: '/gallery',
        label: copy.tabs.photos,
        icon: 'images',
      },
      {
        name: 'settings',
        href: '/settings',
        label: copy.tabs.settings,
        icon: 'settings',
      },
    ],
    [copy.tabs.camera, copy.tabs.map, copy.tabs.photos, copy.tabs.settings]
  )

  const pillColor = isDark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.08)'
  const rippleColor = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)'
  const rowHeight = landscape ? TAB_BAR.landscapeHeight : TAB_BAR.height

  return (
    <View
      accessibilityRole="tablist"
      style={{
        width: '100%',
        backgroundColor: colors.surface,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: colors.border,
        paddingBottom: Math.max(insets.bottom, TAB_BAR.minBottomPad),
        paddingLeft: insets.left,
        paddingRight: insets.right,
      }}
    >
      <View
        style={{
          height: rowHeight,
          flexDirection: 'row',
          alignItems: 'stretch',
        }}
      >
        {tabs.map(tab => (
          <TabTrigger key={tab.name} name={tab.name} asChild>
            <DockedTabItem
              label={tab.label}
              icon={tab.icon}
              focusedColor={colors.fg}
              mutedColor={colors.muted}
              pillColor={pillColor}
              rippleColor={rippleColor}
            />
          </TabTrigger>
        ))}
      </View>
    </View>
  )
}
