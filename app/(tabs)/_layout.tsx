import { NativeTabs } from 'expo-router/native-tabs'
import { Tabs, TabList, TabSlot, TabTrigger } from 'expo-router/ui'
import { Platform, View } from 'react-native'

import { AppTabBar } from '@/components/AppTabBar'
import { useI18n } from '@/lib/i18n/locale-context'
import { useAppColors } from '@/lib/theme'

const TAB_ICONS = {
  camera: {
    default: require('../../assets/tab-icons/camera.png'),
    selected: require('../../assets/tab-icons/camera-selected.png'),
  },
  map: {
    default: require('../../assets/tab-icons/map.png'),
    selected: require('../../assets/tab-icons/map-selected.png'),
  },
  images: {
    default: require('../../assets/tab-icons/images.png'),
    selected: require('../../assets/tab-icons/images-selected.png'),
  },
  settings: {
    default: require('../../assets/tab-icons/settings.png'),
    selected: require('../../assets/tab-icons/settings-selected.png'),
  },
} as const

function IosNativeTabLayout() {
  const { copy, locale } = useI18n()
  const colors = useAppColors()

  return (
    <NativeTabs
      key={locale}
      tintColor={colors.fg}
      iconColor={{ default: colors.muted, selected: colors.fg }}
    >
      <NativeTabs.Trigger name="index" accessibilityLabel={copy.tabs.camera}>
        <NativeTabs.Trigger.Icon
          src={TAB_ICONS.camera}
          renderingMode="template"
        />
        <NativeTabs.Trigger.Label hidden>
          {copy.tabs.camera}
        </NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="map" accessibilityLabel={copy.tabs.map}>
        <NativeTabs.Trigger.Icon src={TAB_ICONS.map} renderingMode="template" />
        <NativeTabs.Trigger.Label hidden>
          {copy.tabs.map}
        </NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="gallery" accessibilityLabel={copy.tabs.photos}>
        <NativeTabs.Trigger.Icon
          src={TAB_ICONS.images}
          renderingMode="template"
        />
        <NativeTabs.Trigger.Label hidden>
          {copy.tabs.photos}
        </NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>

      <NativeTabs.Trigger
        name="settings"
        accessibilityLabel={copy.tabs.settings}
      >
        <NativeTabs.Trigger.Icon
          src={TAB_ICONS.settings}
          renderingMode="template"
        />
        <NativeTabs.Trigger.Label hidden>
          {copy.tabs.settings}
        </NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  )
}

function AndroidDockedTabLayout() {
  const { copy } = useI18n()

  return (
    <Tabs style={{ flex: 1 }}>
      <View style={{ flex: 1 }}>
        <TabSlot style={{ flex: 1 }} />
      </View>

      <AppTabBar />

      <TabList style={{ display: 'none' }}>
        <TabTrigger
          name="index"
          href="/"
          accessibilityLabel={copy.tabs.camera}
        />
        <TabTrigger name="map" href="/map" accessibilityLabel={copy.tabs.map} />
        <TabTrigger
          name="gallery"
          href="/gallery"
          accessibilityLabel={copy.tabs.photos}
        />
        <TabTrigger
          name="settings"
          href="/settings"
          accessibilityLabel={copy.tabs.settings}
        />
      </TabList>
    </Tabs>
  )
}

export default function TabLayout() {
  if (Platform.OS === 'ios') {
    return <IosNativeTabLayout />
  }
  return <AndroidDockedTabLayout />
}
