import * as Haptics from '@/lib/haptics'
import { router } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Text, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { AimHeaderButton, AimModeControl } from '@/components/AimTargetControls'
import { Button } from '@/components/Button'
import { FieldMap, type FieldMapHandle } from '@/components/FieldMap'
import { IconButton } from '@/components/IconButton'
import { StampOverlay } from '@/components/StampOverlay'
import { useToast } from '@/components/Toast'
import { finalizeCapture } from '@/lib/capture'
import { copyText } from '@/lib/clipboard'
import { errorMessage } from '@/lib/errors'
import { fonts } from '@/lib/fonts'
import {
  moveAimedTarget,
  useEffectiveGeoSnapshot,
  useGeoSource,
} from '@/lib/geo-source'
import { useOnAppActive } from '@/lib/hooks'
import { useI18n } from '@/lib/i18n/locale-context'
import {
  CAMERA,
  SCREEN_HEADER_TOP_GAP,
  SCREEN_PAD,
  SCREEN_PAD_NARROW,
  screenEdgePad,
  tabScrollBottomPad,
} from '@/lib/layout'
import { MAP_ATTRIBUTION_HEIGHT } from '@/lib/leaflet-map-html'
import { hasForegroundLocationPermission } from '@/lib/location'
import { openInMaps } from '@/lib/location-share'
import { useStampSettings } from '@/lib/settings-context'
import {
  buildLocationInfoText,
  MAP_STAMP_APPEARANCE,
  MAP_STAMP_SCALE,
  mapStampAppearance,
  stampReferenceSize,
} from '@/lib/stamp'
import { radii, useAppColors } from '@/lib/theme'
import { useLiveGeoSnapshot } from '@/lib/use-live-geo'
import { useTabActive } from '@/lib/use-tab-active'
import { useWindForGeo } from '@/lib/wind'

export default function MapScreen() {
  const insets = useSafeAreaInsets()
  const { width, height } = useWindowDimensions()
  const landscape = width > height
  const colors = useAppColors()
  const { copy } = useI18n()
  const { settings } = useStampSettings()
  const { showError, showSuccess } = useToast()
  const live = useLiveGeoSnapshot()
  const geo = useEffectiveGeoSnapshot()
  const wind = useWindForGeo(geo.lat, geo.lon)
  const stampGeo = useMemo(() => ({ ...geo, wind }), [geo, wind])
  const { mode, sticky } = useGeoSource()
  const active = useTabActive('map')
  const mapRef = useRef<FieldMapHandle>(null)
  const [saving, setSaving] = useState(false)
  const [locationGranted, setLocationGranted] = useState(true)

  const refreshLocationPermission = useCallback(() => {
    void hasForegroundLocationPermission().then(setLocationGranted)
  }, [])
  useOnAppActive(refreshLocationPermission)
  useEffect(() => {
    if (active) refreshLocationPermission()
  }, [active, refreshLocationPermission])

  const padLeft = screenEdgePad(
    insets.left,
    landscape ? SCREEN_PAD : SCREEN_PAD_NARROW
  )
  const padRight = screenEdgePad(
    insets.right,
    landscape ? SCREEN_PAD : SCREEN_PAD_NARROW
  )
  const [mapSize, setMapSize] = useState({
    width: Math.max(1, width - padLeft - padRight),
    height: 0,
  })

  const focusLat = geo.lat
  const focusLon = geo.lon
  const hasCoords =
    focusLat != null &&
    focusLon != null &&
    Number.isFinite(focusLat) &&
    Number.isFinite(focusLon)
  const mapReady = mapSize.width > 1 && mapSize.height > 1
  const infoText = useMemo(
    () => buildLocationInfoText(stampGeo, settings),
    [stampGeo, settings]
  )
  const canShareLocation = infoText.trim().length > 0
  const stampAppearance = useMemo(
    () => mapStampAppearance(settings),
    [settings]
  )
  const recenterToken = `${mode}:${sticky != null ? 'aimed' : 'live'}`

  const onAimDragEnd = useCallback(
    async (lat: number, lon: number): Promise<boolean> => {
      const result = moveAimedTarget(lat, lon)
      if (!result.ok) {
        showError(copy.aim.title, copy.aim.moveFailed)
        return false
      }
      showSuccess(copy.aim.moved, `~${result.sticky.distanceM} m`)
      return true
    },
    [
      copy.aim.moved,
      copy.aim.moveFailed,
      copy.aim.title,
      showError,
      showSuccess,
    ]
  )

  const onCopy = async () => {
    await Haptics.selectionAsync()
    if (await copyText(infoText)) showSuccess(copy.map.copied)
    else showError(copy.map.copyFailed, copy.map.copyFailedBody)
  }

  const onOpenMaps = async () => {
    if (geo.lat == null || geo.lon == null) return
    await Haptics.selectionAsync()
    if (!(await openInMaps(geo.lat, geo.lon))) {
      showError(copy.map.openInMapsFailed, copy.map.retrySoon)
    }
  }

  const onSavePhoto = async () => {
    if (saving || !hasCoords) return
    const map = mapRef.current
    if (!map) {
      showError(copy.map.savePhotoFailed, copy.map.retrySoon)
      return
    }
    await Haptics.selectionAsync()
    setSaving(true)
    try {
      const photoUri = await map.captureJpeg()
      const snap = { ...stampGeo, takenAt: new Date() }
      await finalizeCapture(photoUri, snap, settings, {
        minScale: 0,
        referenceMultiplier: MAP_STAMP_SCALE,
        textColor: MAP_STAMP_APPEARANCE.textColor,
        backgroundColor: MAP_STAMP_APPEARANCE.backgroundColor,
        backgroundAlpha: stampAppearance.backgroundAlpha,
        shadowColor: MAP_STAMP_APPEARANCE.shadowColor,
        bottomInsetRatio: MAP_ATTRIBUTION_HEIGHT / Math.max(1, mapSize.height),
      })
      showSuccess(copy.map.savedPhoto)
    } catch (error) {
      showError(
        copy.map.savePhotoFailed,
        errorMessage(error, copy.map.retrySoon)
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <View
      className="flex-1 bg-canvas dark:bg-canvas-inverse"
      style={{ paddingTop: insets.top + SCREEN_HEADER_TOP_GAP }}
    >
      <View
        style={{
          paddingLeft: padLeft,
          paddingRight: padRight,
          paddingBottom: 12,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <Text
          style={{
            flex: 1,
            fontFamily: fonts.bold,
            fontSize: 28,
            color: colors.fg,
            letterSpacing: -0.4,
          }}
        >
          {copy.map.title}
        </Text>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: CAMERA.sideGap,
          }}
        >
          <AimHeaderButton />
          <IconButton
            name="sliders"
            accessibilityLabel={copy.camera.stampSettings}
            onPress={() => {
              void Haptics.selectionAsync()
              router.push('/configuration')
            }}
          />
        </View>
      </View>

      <View
        className="flex-1"
        style={{
          paddingBottom: tabScrollBottomPad(insets.bottom, { landscape }),
          paddingLeft: padLeft,
          paddingRight: padRight,
          gap: landscape ? 12 : 16,
        }}
      >
        {sticky != null ? <AimModeControl expand /> : null}

        <View
          style={{
            flex: 1,
            borderRadius: radii.md,
            overflow: 'hidden',
            backgroundColor: colors.surfaceMuted,
          }}
          onLayout={event => {
            const { width: nextWidth, height: nextHeight } =
              event.nativeEvent.layout
            setMapSize(prev =>
              Math.abs(prev.width - nextWidth) < 1 &&
              Math.abs(prev.height - nextHeight) < 1
                ? prev
                : { width: nextWidth, height: nextHeight }
            )
          }}
        >
          {hasCoords && focusLat != null && focusLon != null ? (
            <>
              <FieldMap
                ref={mapRef}
                active={active}
                focusLat={focusLat}
                focusLon={focusLon}
                liveLat={live.lat}
                liveLon={live.lon}
                heading={live.heading}
                isAimedTarget={!!geo.isAimedTarget}
                aimedTitle={copy.stamp.aimedPoint}
                recenterToken={recenterToken}
                onAimDragEnd={geo.isAimedTarget ? onAimDragEnd : undefined}
              />
              {mapReady ? (
                <StampOverlay
                  frameWidth={stampReferenceSize(mapSize.width, mapSize.height)}
                  scale={MAP_STAMP_SCALE}
                  appearance={stampAppearance}
                  bottomInset={MAP_ATTRIBUTION_HEIGHT}
                />
              ) : null}
            </>
          ) : (
            <View
              style={{
                flex: 1,
                alignItems: 'center',
                justifyContent: 'center',
                paddingHorizontal: 24,
              }}
            >
              <Text
                style={{
                  fontFamily: fonts.medium,
                  fontSize: 15,
                  lineHeight: 22,
                  color: colors.muted,
                  textAlign: 'center',
                }}
              >
                {locationGranted ? copy.map.waiting : copy.map.emptyHint}
              </Text>
            </View>
          )}
        </View>

        {landscape ? (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button
              label={copy.map.savePhoto}
              name="camera"
              onPress={() => {
                void onSavePhoto()
              }}
              loading={saving}
              disabled={!hasCoords || saving}
              flex
            />
            <Button
              label={copy.map.copy}
              name="copy"
              variant="secondary"
              onPress={() => {
                void onCopy()
              }}
              flex
              disabled={!canShareLocation}
            />
            <Button
              label={copy.map.openInMaps}
              name="externalLink"
              variant="secondary"
              onPress={() => {
                void onOpenMaps()
              }}
              flex
              disabled={!hasCoords}
            />
          </View>
        ) : (
          <>
            <Button
              label={copy.map.savePhoto}
              name="camera"
              onPress={() => {
                void onSavePhoto()
              }}
              loading={saving}
              disabled={!hasCoords || saving}
            />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Button
                label={copy.map.copy}
                name="copy"
                variant="secondary"
                onPress={() => {
                  void onCopy()
                }}
                flex
                disabled={!canShareLocation}
              />
              <Button
                label={copy.map.openInMaps}
                name="externalLink"
                variant="secondary"
                onPress={() => {
                  void onOpenMaps()
                }}
                flex
                disabled={!hasCoords}
              />
            </View>
          </>
        )}
      </View>
    </View>
  )
}
