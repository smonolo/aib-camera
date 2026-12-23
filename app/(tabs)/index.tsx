import { CameraView, type FlashMode } from 'expo-camera'
import * as Haptics from '@/lib/haptics'
import { Image } from 'expo-image'
import { useKeepAwake } from 'expo-keep-awake'
import { router, useFocusEffect } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Platform,
  Pressable,
  Text,
  View,
  type HostInstance,
  type LayoutChangeEvent,
} from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import {
  AimChromeButton,
  AimModeControl,
  openAimTargetSheet,
} from '@/components/AimTargetControls'
import { CameraChromeButton } from '@/components/CameraChromeButton'
import { Button } from '@/components/Button'
import { PermissionGate } from '@/components/PermissionGate'
import { StampOverlay } from '@/components/StampOverlay'
import { useToast } from '@/components/Toast'
import {
  formatZoomChipLabel,
  formatZoomLabel,
  type ZoomOption,
} from '@/lib/camera-zoom'
import { finalizeCapture, resolveCaptureGeo } from '@/lib/capture'
import { errorMessage } from '@/lib/errors'
import { fonts } from '@/lib/fonts'
import { useOnAppActive } from '@/lib/hooks'
import { useI18n } from '@/lib/i18n/locale-context'
import { softVoid, warn } from '@/lib/soft'
import { CAMERA, cameraBottomChrome, cameraLetterboxLayout } from '@/lib/layout'
import { useStampSettings } from '@/lib/settings-context'
import {
  stampChromePad,
  stampLayoutMetrics,
  stampReferenceSize,
} from '@/lib/stamp'
import { getLatestCapture } from '@/lib/storage'
import { radii, useAppColorScheme, useAppColors } from '@/lib/theme'
import {
  cloneStampSettings,
  type CaptureRecord,
  type GeoSnapshot,
  type StampSettings,
} from '@/lib/types'
import { useCameraZoom } from '@/lib/use-camera-zoom'
import { useTabActive } from '@/lib/use-tab-active'
import { createSerialQueue } from '@/lib/util'

export default function CameraScreen() {
  return (
    <PermissionGate>
      <CameraExperience />
    </PermissionGate>
  )
}

function CameraExperience() {
  const active = useTabActive('index')
  const insets = useSafeAreaInsets()
  const colors = useAppColors()
  const scheme = useAppColorScheme()
  const rootRef = useRef<HostInstance>(null)
  const cameraRef = useRef<CameraView>(null)
  const zoomBtnRef = useRef<HostInstance>(null)
  const zoomMenuOpenRef = useRef(false)
  const { settings } = useStampSettings()
  const { showError, showInfo } = useToast()
  const { copy, locale } = useI18n()
  const enqueue = useRef(createSerialQueue()).current
  const warnedAlbumDenied = useRef(false)
  const lightChrome = scheme === 'light'

  const [flash, setFlash] = useState<FlashMode>('off')
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false)
  const [menuAnchor, setMenuAnchor] = useState<{
    right: number
    bottom: number
  } | null>(null)
  const [shutterBusy, setShutterBusy] = useState(false)
  const [pendingProcessing, setPendingProcessing] = useState(0)
  const shutterBusyRef = useRef(false)
  const [cameraReady, setCameraReady] = useState(false)
  const [cameraFailed, setCameraFailed] = useState(false)
  const [cameraKey, setCameraKey] = useState(0)
  const previewPaused = useRef(false)
  const [latestCapture, setLatestCapture] = useState<CaptureRecord | null>(null)
  const [viewport, setViewport] = useState({ width: 0, height: 0 })
  const shutterFlash = useSharedValue(0)
  const shutterFlashStyle = useAnimatedStyle(() => ({
    opacity: shutterFlash.value,
  }))
  const {
    zoom,
    selectedLens,
    selectedZoomKey,
    zoomOptions,
    pinchFactor,
    liveFactorShared,
    pinchStartFactor,
    applyZoomOption,
    beginPinchZoom,
    updatePinchZoom,
    endPinchZoom,
    resetZoomToDefault,
    refreshLenses,
    setAvailableLenses,
  } = useCameraZoom(cameraRef)

  const letterbox = useMemo(
    () =>
      cameraLetterboxLayout(viewport.width, viewport.height, {
        topSafe: insets.top,
        bottomSafe: insets.bottom,
        leftSafe: insets.left,
        rightSafe: insets.right,
      }),
    [
      viewport.width,
      viewport.height,
      insets.top,
      insets.bottom,
      insets.left,
      insets.right,
    ]
  )

  const chromePad = useMemo(() => {
    if (letterbox.previewWidth <= 0 || letterbox.previewHeight <= 0) {
      return CAMERA.framePad
    }
    return stampChromePad(
      stampLayoutMetrics(
        stampReferenceSize(letterbox.previewWidth, letterbox.previewHeight),
        settings
      )
    )
  }, [letterbox.previewWidth, letterbox.previewHeight, settings])

  const onViewportLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout
    setViewport(current =>
      current.width === width && current.height === height
        ? current
        : { width, height }
    )
  }, [])

  const refreshLatestCapture = useCallback(async () => {
    setLatestCapture(await getLatestCapture())
  }, [])

  useFocusEffect(
    useCallback(() => {
      void refreshLatestCapture()
    }, [refreshLatestCapture])
  )

  const playShutterFlash = useCallback(() => {
    shutterFlash.value = 0
    shutterFlash.value = withSequence(
      withTiming(1, { duration: 35 }),
      withTiming(0, { duration: 220 })
    )
  }, [shutterFlash])

  const openPhotos = useCallback(() => {
    void Haptics.selectionAsync()
    router.push('/gallery')
  }, [])

  const openLatestPhoto = useCallback(() => {
    if (!latestCapture) return
    void Haptics.selectionAsync()
    router.push(`/photo/${latestCapture.id}`)
  }, [latestCapture])

  const closeZoomMenu = useCallback(() => {
    zoomMenuOpenRef.current = false
    setZoomMenuOpen(false)
    setMenuAnchor(null)
  }, [])

  const toggleFlash = useCallback(() => {
    void Haptics.selectionAsync()
    setFlash(current => (current === 'off' ? 'on' : 'off'))
  }, [])

  const openStampSettings = useCallback(() => {
    closeZoomMenu()
    void Haptics.selectionAsync()
    router.push('/configuration')
  }, [closeZoomMenu])

  const openAimTarget = useCallback(() => {
    closeZoomMenu()
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)
    openAimTargetSheet()
  }, [closeZoomMenu])

  const reportCaptureError = useCallback(
    (error: unknown) => {
      warn('Capture failed', error)
      showError(
        copy.camera.captureFailed,
        errorMessage(error, copy.camera.captureFailedBody)
      )
    },
    [copy.camera.captureFailed, copy.camera.captureFailedBody, showError]
  )

  const toggleZoomMenu = useCallback(() => {
    if (shutterBusyRef.current) return
    void Haptics.selectionAsync()
    if (zoomMenuOpenRef.current) {
      closeZoomMenu()
      return
    }

    const btn = zoomBtnRef.current
    const root = rootRef.current
    if (!btn || !root) {
      zoomMenuOpenRef.current = true
      setMenuAnchor(null)
      setZoomMenuOpen(true)
      return
    }

    btn.measureInWindow((bx, by, bw) => {
      root.measureInWindow((rx, ry, rw, rh) => {
        zoomMenuOpenRef.current = true
        setMenuAnchor({
          right: rw - (bx - rx + bw),
          bottom: rh - (by - ry) + 10,
        })
        setZoomMenuOpen(true)
      })
    })
  }, [closeZoomMenu])

  const selectZoomOption = useCallback(
    (option: ZoomOption) => {
      closeZoomMenu()
      applyZoomOption(option)
    },
    [applyZoomOption, closeZoomMenu]
  )

  useEffect(() => {
    if (!zoomMenuOpenRef.current) return
    closeZoomMenu()
  }, [closeZoomMenu, viewport.width, viewport.height])

  const restartCamera = useCallback(() => {
    previewPaused.current = false
    setCameraReady(false)
    setCameraFailed(false)
    setCameraKey(key => key + 1)
  }, [])

  useOnAppActive(() => {
    if (cameraFailed) restartCamera()
  })

  useEffect(() => {
    if (Platform.OS !== 'android' || shutterBusy) return
    const camera = cameraRef.current
    if (!camera) return
    if (active && previewPaused.current) {
      previewPaused.current = false
      void softVoid('Resume preview failed', () => camera.resumePreview())
    } else if (!active && cameraReady) {
      previewPaused.current = true
      setCameraReady(false)
      void softVoid('Pause preview failed', () => camera.pausePreview())
    }
  }, [active, cameraReady, shutterBusy])

  const queueCapture = useCallback(
    (
      photoUri: string,
      pendingSnap: Promise<GeoSnapshot>,
      stampSettings: StampSettings
    ) => {
      setPendingProcessing(count => count + 1)
      void enqueue(async () => {
        try {
          setLatestCapture(
            await finalizeCapture(
              photoUri,
              await pendingSnap,
              stampSettings,
              undefined,
              {
                onStampFailed: () =>
                  showError(
                    copy.camera.stampFailedTitle,
                    copy.camera.stampFailedBody
                  ),
                onAlbumPermissionDenied: () => {
                  if (warnedAlbumDenied.current) return
                  warnedAlbumDenied.current = true
                  showInfo(
                    copy.camera.albumSaveDeniedTitle,
                    copy.camera.albumSaveDeniedBody
                  )
                },
              }
            )
          )
        } catch (error) {
          reportCaptureError(error)
        } finally {
          setPendingProcessing(count => Math.max(0, count - 1))
        }
      })
    },
    [
      copy.camera.albumSaveDeniedBody,
      copy.camera.albumSaveDeniedTitle,
      copy.camera.stampFailedBody,
      copy.camera.stampFailedTitle,
      enqueue,
      reportCaptureError,
      showError,
      showInfo,
    ]
  )

  const takePhoto = useCallback(async () => {
    if (!cameraReady || shutterBusyRef.current || !cameraRef.current) return

    shutterBusyRef.current = true
    setShutterBusy(true)
    playShutterFlash()
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)

    try {
      const pendingSnap = resolveCaptureGeo()
      const stampSettings = cloneStampSettings(settings)
      const photo = await takePictureWithFallback(cameraRef.current)

      if (!photo?.uri) throw new Error(copy.camera.captureFailed)

      queueCapture(photo.uri, pendingSnap, stampSettings)
    } catch (error) {
      reportCaptureError(error)
    } finally {
      shutterBusyRef.current = false
      setShutterBusy(false)
    }
  }, [
    cameraReady,
    copy.camera.captureFailed,
    playShutterFlash,
    queueCapture,
    reportCaptureError,
    settings,
  ])

  const swipeToPhotos = useMemo(
    () =>
      Gesture.Pan()
        .activeOffsetX([-40, 40])
        .onEnd(event => {
          if (event.translationX < -80) runOnJS(openPhotos)()
        }),
    [openPhotos]
  )

  const pinchToZoom = useMemo(
    () =>
      Gesture.Pinch()
        .enabled(cameraReady && !shutterBusy)
        .onBegin(() => {
          pinchStartFactor.value = liveFactorShared.value
        })
        .onStart(() => {
          runOnJS(beginPinchZoom)(pinchStartFactor.value)
        })
        .onUpdate(event => {
          runOnJS(updatePinchZoom)(pinchStartFactor.value, event.scale)
        })
        .onFinalize(() => {
          runOnJS(endPinchZoom)()
        }),
    [
      cameraReady,
      shutterBusy,
      beginPinchZoom,
      updatePinchZoom,
      endPinchZoom,
      pinchStartFactor,
      liveFactorShared,
    ]
  )

  const onDoubleTapResetZoom = useCallback(() => {
    void Haptics.selectionAsync()
    resetZoomToDefault()
  }, [resetZoomToDefault])

  const doubleTapResetZoom = useMemo(
    () =>
      Gesture.Tap()
        .numberOfTaps(2)
        .maxDuration(280)
        .onEnd(() => {
          runOnJS(onDoubleTapResetZoom)()
        }),
    [onDoubleTapResetZoom]
  )

  const longPressAim = useMemo(
    () =>
      Gesture.LongPress()
        .minDuration(450)
        .maxDistance(14)
        .onStart(() => {
          runOnJS(openAimTarget)()
        }),
    [openAimTarget]
  )

  const previewGestures = useMemo(
    () =>
      Gesture.Simultaneous(
        swipeToPhotos,
        pinchToZoom,
        doubleTapResetZoom,
        longPressAim
      ),
    [swipeToPhotos, pinchToZoom, doubleTapResetZoom, longPressAim]
  )

  const bottomPad = cameraBottomChrome(insets.bottom) + CAMERA.chromePad
  const flashOn = flash === 'on'
  const thumbTop = (CAMERA.shutterRow - CAMERA.thumbSize) / 2
  const showThumb = latestCapture != null || pendingProcessing > 0
  const previewReady = letterbox.previewHeight > 0
  const flashButton = (
    <CameraChromeButton
      onPress={toggleFlash}
      accessibilityLabel={flashOn ? copy.camera.flashOn : copy.camera.flashOff}
      name={flashOn ? 'flash' : 'flashOff'}
      color={flashOn ? '#171717' : undefined}
      backgroundColor={flashOn ? '#FACC15' : undefined}
    />
  )

  const stampSettingsButton = (
    <CameraChromeButton
      onPress={openStampSettings}
      accessibilityLabel={copy.camera.stampSettings}
      name="sliders"
    />
  )

  const recentThumb = showThumb ? (
    <Pressable
      onPress={openLatestPhoto}
      disabled={!latestCapture}
      accessibilityLabel={
        pendingProcessing > 0 && !latestCapture
          ? copy.camera.processingPhoto
          : copy.camera.recentPhoto
      }
      style={{
        width: CAMERA.thumbSize,
        height: CAMERA.thumbSize,
        borderRadius: CAMERA.thumbRadius,
        borderWidth: 1.5,
        borderColor: lightChrome ? 'rgba(0,0,0,0.18)' : 'rgba(255,255,255,0.4)',
        backgroundColor: lightChrome ? 'rgba(0,0,0,0.08)' : 'rgba(0,0,0,0.35)',
      }}
    >
      <View
        style={{
          flex: 1,
          borderRadius: CAMERA.thumbRadius - 1.5,
          overflow: 'hidden',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {latestCapture ? (
          <Image
            source={{ uri: latestCapture.uri }}
            style={{ width: '100%', height: '100%' }}
            contentFit="cover"
          />
        ) : null}
        {pendingProcessing > 0 ? (
          <View
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgba(0,0,0,0.45)',
            }}
          >
            <ActivityIndicator color={lightChrome ? colors.fg : '#FAFAFA'} />
          </View>
        ) : null}
      </View>
    </Pressable>
  ) : null

  const chromeMenuRowStyle = (selected: boolean) => ({
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: selected
      ? lightChrome
        ? 'rgba(0,0,0,0.06)'
        : 'rgba(255,255,255,0.1)'
      : 'transparent',
  })

  const showZoomChrome = zoomOptions.length >= 2
  const useCommaZoom = locale === 'it'

  const zoomLevelLabel = (() => {
    const selected = zoomOptions.find(option => option.key === selectedZoomKey)
    if (!selected) return '1×'
    const label = formatZoomChipLabel(
      selected,
      selectedZoomKey,
      pinchFactor,
      useCommaZoom
    )
    return label.includes('×') ? label : `${label}×`
  })()

  const zoomButton = showZoomChrome ? (
    <View
      ref={zoomBtnRef}
      collapsable={false}
      style={{
        width: CAMERA.sideButton,
        height: CAMERA.sideButton,
      }}
    >
      <CameraChromeButton
        onPress={toggleZoomMenu}
        accessibilityLabel={`${copy.camera.zoom} ${zoomLevelLabel}`}
        label={zoomLevelLabel}
      />
    </View>
  ) : null

  const zoomMenuPanel =
    !zoomMenuOpen || !showZoomChrome ? null : (
      <View
        pointerEvents="box-none"
        style={{
          position: 'absolute',
          zIndex: 22,
          right: menuAnchor?.right ?? CAMERA.thumbInset,
          bottom:
            menuAnchor?.bottom ??
            bottomPad +
              (CAMERA.shutterRow - CAMERA.sideButton) / 2 +
              CAMERA.sideButton +
              10,
          minWidth: 148,
          borderRadius: radii.md,
          overflow: 'hidden',
          backgroundColor: colors.canvas,
          borderWidth: 1,
          borderColor: lightChrome
            ? 'rgba(0,0,0,0.08)'
            : 'rgba(255,255,255,0.12)',
        }}
      >
        {zoomOptions.map(option => {
          const selected = option.key === selectedZoomKey
          const display = formatZoomLabel(option.factor, useCommaZoom, true)
          return (
            <Pressable
              key={option.key}
              onPress={() => selectZoomOption(option)}
              accessibilityRole="menuitem"
              accessibilityState={{ selected }}
              accessibilityLabel={`${copy.camera.zoom} ${display}`}
              style={chromeMenuRowStyle(selected)}
            >
              <Text
                style={{
                  fontFamily: fonts.semibold,
                  fontSize: 14,
                  color: colors.fg,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {display}
              </Text>
            </Pressable>
          )
        })}
      </View>
    )

  const shutterButton = (
    <Pressable
      onPress={() => void takePhoto()}
      disabled={!cameraReady || shutterBusy}
      accessibilityLabel={copy.camera.shutter}
      style={{
        width: CAMERA.shutterOuter,
        height: CAMERA.shutterOuter,
        borderRadius: radii.full,
        borderWidth: 4,
        borderColor: lightChrome ? colors.fg : 'rgba(255,255,255,0.85)',
        alignItems: 'center',
        justifyContent: 'center',
        opacity: shutterBusy ? 0.7 : 1,
      }}
    >
      <View
        style={{
          width: CAMERA.shutterInner,
          height: CAMERA.shutterInner,
          borderRadius: radii.full,
          backgroundColor: lightChrome ? colors.fg : '#FFFFFF',
        }}
      />
    </Pressable>
  )

  const preview = (
    <GestureDetector gesture={previewGestures}>
      <View
        accessibilityHint={copy.aim.longPressHint}
        style={{
          width: letterbox.previewWidth,
          height: letterbox.previewHeight,
          overflow: 'hidden',
          backgroundColor: '#000000',
        }}
      >
        {active ? <KeepAwake /> : null}
        <CameraView
          key={cameraKey}
          ref={cameraRef}
          active={Platform.OS === 'ios' ? active : undefined}
          style={{ flex: 1 }}
          facing="back"
          flash={flash}
          zoom={zoom}
          animateShutter={false}
          selectedLens={Platform.OS === 'ios' ? selectedLens : undefined}
          onMountError={({ message }) => {
            warn('Camera mount failed', message)
            setCameraReady(false)
            setCameraFailed(true)
          }}
          onCameraReady={() => {
            setCameraFailed(false)
            setCameraReady(true)
            void refreshLenses()
          }}
          onAvailableLensesChanged={({ lenses }) => {
            setAvailableLenses(lenses)
          }}
        />

        <Animated.View
          pointerEvents="none"
          style={[
            {
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              backgroundColor: '#FFFFFF',
            },
            shutterFlashStyle,
          ]}
        />

        <StampOverlay
          frameWidth={stampReferenceSize(
            letterbox.previewWidth,
            letterbox.previewHeight
          )}
        />

        {cameraFailed ? (
          <View
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              alignItems: 'center',
              justifyContent: 'center',
              gap: 12,
              padding: 24,
              backgroundColor: colors.canvas,
            }}
          >
            <Text
              style={{
                fontFamily: fonts.semibold,
                fontSize: 17,
                color: colors.fg,
                textAlign: 'center',
              }}
            >
              {copy.camera.unavailable}
            </Text>
            <Text
              style={{
                fontFamily: fonts.regular,
                fontSize: 15,
                lineHeight: 22,
                color: colors.muted,
                textAlign: 'center',
              }}
            >
              {copy.camera.unavailableBody}
            </Text>
            <Button label={copy.camera.retry} onPress={restartCamera} />
          </View>
        ) : null}
      </View>
    </GestureDetector>
  )

  return (
    <View
      ref={rootRef}
      collapsable={false}
      className="flex-1 bg-canvas dark:bg-canvas-inverse"
      onLayout={onViewportLayout}
    >
      {previewReady ? (
        <>
          {zoomMenuOpen ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={copy.aim.close}
              onPress={closeZoomMenu}
              style={{
                position: 'absolute',
                zIndex: 20,
                top: 0,
                right: 0,
                bottom: 0,
                left: 0,
              }}
            />
          ) : null}
          {zoomMenuPanel}
          {letterbox.landscape ? (
            <>
              <View
                pointerEvents="none"
                style={{ height: letterbox.topBand, width: '100%' }}
              />

              <View
                style={{
                  flexDirection: 'row',
                  height: letterbox.previewHeight,
                  width: '100%',
                }}
              >
                <View
                  pointerEvents="box-none"
                  style={{
                    width: letterbox.leftBand,
                    height: '100%',
                    justifyContent: 'center',
                    alignItems: 'flex-end',
                    paddingLeft: insets.left + CAMERA.landscapeRailPad,
                    paddingRight: CAMERA.landscapeRailPad,
                    paddingVertical: CAMERA.landscapeChromeGap,
                  }}
                >
                  <View
                    style={{
                      alignItems: 'center',
                      gap: CAMERA.landscapeChromeGap,
                    }}
                  >
                    {flashButton}
                    <AimModeControl />
                    <AimChromeButton />
                    {stampSettingsButton}
                  </View>
                </View>

                {preview}

                <View
                  pointerEvents="box-none"
                  style={{
                    width: letterbox.rightBand,
                    height: '100%',
                    justifyContent: 'center',
                    alignItems: 'flex-start',
                    paddingLeft: CAMERA.landscapeRailPad,
                    paddingRight: insets.right + CAMERA.landscapeRailPad,
                  }}
                >
                  <View
                    style={{
                      flex: 1,
                      width: '100%',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: CAMERA.landscapeChromeGap,
                      paddingVertical: CAMERA.landscapeChromeGap,
                    }}
                  >
                    {recentThumb}
                    {shutterButton}
                    {zoomButton}
                  </View>
                </View>
              </View>

              <View
                pointerEvents="none"
                style={{
                  flex: 1,
                  minHeight: letterbox.bottomBand,
                }}
              />
            </>
          ) : (
            <>
              <View
                pointerEvents="box-none"
                style={{ height: letterbox.topBand, width: '100%' }}
              >
                <View
                  pointerEvents="box-none"
                  style={{
                    marginTop: insets.top + CAMERA.topChromePad,
                    width: letterbox.previewWidth,
                    height: CAMERA.sideButton,
                    alignSelf: 'center',
                  }}
                >
                  <View
                    style={{
                      position: 'absolute',
                      left: chromePad,
                      top: 0,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: CAMERA.sideGap,
                    }}
                  >
                    {flashButton}
                  </View>
                  <View
                    style={{
                      position: 'absolute',
                      right: chromePad,
                      top: 0,
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: CAMERA.sideGap,
                    }}
                  >
                    <AimModeControl />
                    <AimChromeButton />
                    {stampSettingsButton}
                  </View>
                </View>
              </View>

              <View style={{ alignSelf: 'center' }}>{preview}</View>

              <View
                pointerEvents="box-none"
                style={{
                  flex: 1,
                  minHeight: letterbox.bottomBand,
                  justifyContent: 'flex-end',
                  alignItems: 'center',
                  paddingBottom: bottomPad,
                }}
              >
                <View
                  style={{
                    width: '100%',
                    height: CAMERA.shutterRow,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {recentThumb ? (
                    <View
                      style={{
                        position: 'absolute',
                        left: CAMERA.thumbInset,
                        top: thumbTop,
                      }}
                    >
                      {recentThumb}
                    </View>
                  ) : null}

                  {shutterButton}

                  {zoomButton ? (
                    <View
                      pointerEvents="box-none"
                      style={{
                        position: 'absolute',
                        right: CAMERA.thumbInset,
                        bottom: (CAMERA.shutterRow - CAMERA.sideButton) / 2,
                      }}
                    >
                      {zoomButton}
                    </View>
                  ) : null}
                </View>
              </View>
            </>
          )}
        </>
      ) : null}
    </View>
  )
}

function KeepAwake() {
  useKeepAwake()
  return null
}

async function takePictureWithFallback(camera: CameraView) {
  try {
    return await camera.takePictureAsync({
      quality: 1,
      shutterSound: true,
    })
  } catch (error) {
    warn('takePictureAsync quality=1 failed; retrying', error)
    return camera.takePictureAsync({
      quality: 0.85,
      shutterSound: false,
    })
  }
}
