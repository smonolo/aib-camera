import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type Ref,
} from 'react'
import { Platform, StyleSheet, Text, View } from 'react-native'
import { WebView as RNWebView } from 'react-native-webview'

import { Button } from '@/components/Button'
import { IconButton } from '@/components/IconButton'
import type { FieldMapProps } from '@/lib/field-map'
import { fonts } from '@/lib/fonts'
import { useOnAppActive } from '@/lib/hooks'
import { useI18n } from '@/lib/i18n/locale-context'
import {
  buildLeafletMapHtml,
  leafletCaptureScript,
  leafletInvalidateSizeScript,
  leafletRecenterScript,
  leafletUpdateScript,
  parseLeafletMapMessage,
  type LeafletMapState,
} from '@/lib/leaflet-map-html'
import { isMapDocumentUrl, registerRendererCrash } from '@/lib/map-recovery'
import { writeJpegDataUrl } from '@/lib/map-snapshot'
import { warn } from '@/lib/soft'
import { radii, useAppColors } from '@/lib/theme'

type MapWebViewHandle = {
  injectJavaScript: (script: string) => void
}

type MapWebViewProps = {
  ref?: Ref<MapWebViewHandle>
  style?: object
  originWhitelist?: string[]
  source: { html: string }
  onError?: () => void
  onRenderProcessGone?: () => void
  onContentProcessDidTerminate?: () => void
  onShouldStartLoadWithRequest?: (request: { url: string }) => boolean
  onMessage?: (event: { nativeEvent: { data: string } }) => void
  setSupportMultipleWindows?: boolean
  nestedScrollEnabled?: boolean
  scrollEnabled?: boolean
  overScrollMode?: string
  forceDarkOn?: boolean
  setBuiltInZoomControls?: boolean
  textZoom?: number
  applicationNameForUserAgent?: string
}

const WebView = RNWebView as unknown as ComponentType<MapWebViewProps>

const CAPTURE_TIMEOUT_MS = 15_000
const READY_TIMEOUT_MS = 15_000
const RECOVER_DELAY_MS = 250
const PUSH_INTERVAL_MS = 180
const RELEASE_WHEN_HIDDEN_MS = 20_000
const ORIGIN_WHITELIST = ['*']

type PendingCapture = {
  resolve: (uri: string) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

export type FieldMapHandle = {
  captureJpeg: () => Promise<string>
}

export const FieldMap = forwardRef<FieldMapHandle, FieldMapProps>(
  function FieldMap(props, ref) {
    const { active, recenterToken, onAimDragEnd } = props
    const { copy } = useI18n()
    const colors = useAppColors()
    const [mounted, setMounted] = useState(active)
    const [reloadKey, setReloadKey] = useState(0)
    const [failed, setFailed] = useState(false)
    const [tilesAvailable, setTilesAvailable] = useState(true)
    const [following, setFollowing] = useState(true)

    const webRef = useRef<MapWebViewHandle>(null)
    const readyRef = useRef(false)
    const crashesRef = useRef<number[]>([])
    const lastPushRef = useRef('')
    const pushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const pendingCaptureRef = useRef<PendingCapture | null>(null)
    const onAimDragEndRef = useRef(onAimDragEnd)
    onAimDragEndRef.current = onAimDragEnd
    const activeRef = useRef(active)
    activeRef.current = active

    const mapState: LeafletMapState = {
      focusLat: props.focusLat,
      focusLon: props.focusLon,
      liveLat: props.liveLat,
      liveLon: props.liveLon,
      heading: props.heading,
      isAimedTarget: props.isAimedTarget,
      aimedTitle: props.aimedTitle,
    }
    const mapStateRef = useRef(mapState)
    mapStateRef.current = mapState
    const serializedState = JSON.stringify(mapState)

    const source = useMemo(
      () => ({ html: buildLeafletMapHtml(mapStateRef.current) }),
      [reloadKey, mounted]
    )

    const inject = useCallback((script: string) => {
      if (readyRef.current) webRef.current?.injectJavaScript(script)
    }, [])

    const pushNow = useCallback(() => {
      if (!readyRef.current || !activeRef.current) return
      const serialized = JSON.stringify(mapStateRef.current)
      if (serialized === lastPushRef.current) return
      lastPushRef.current = serialized
      inject(leafletUpdateScript(mapStateRef.current))
    }, [inject])

    const recenter = useCallback(() => {
      const { focusLat, focusLon } = mapStateRef.current
      inject(leafletRecenterScript(focusLat, focusLon))
    }, [inject])

    const settleCapture = useCallback((): PendingCapture | null => {
      const pending = pendingCaptureRef.current
      pendingCaptureRef.current = null
      if (pending) clearTimeout(pending.timer)
      return pending
    }, [])

    const resetSession = useCallback(() => {
      readyRef.current = false
      lastPushRef.current = ''
      if (pushTimerRef.current) {
        clearTimeout(pushTimerRef.current)
        pushTimerRef.current = null
      }
      settleCapture()?.reject(new Error(copy.map.retrySoon))
    }, [copy.map.retrySoon, settleCapture])
    const resetSessionRef = useRef(resetSession)
    resetSessionRef.current = resetSession

    const reload = useCallback(() => {
      resetSessionRef.current()
      setFailed(false)
      setTilesAvailable(true)
      setFollowing(true)
      setReloadKey(count => count + 1)
    }, [])

    const onRendererGone = useCallback(() => {
      resetSessionRef.current()
      const { crashes, canRecover } = registerRendererCrash(crashesRef.current)
      crashesRef.current = crashes
      warn(`Map renderer gone (${crashes.length} recent)`)
      setMounted(false)
      if (!canRecover) setFailed(true)
    }, [])

    useEffect(() => {
      if (!active || mounted || failed) return
      const timer = setTimeout(() => {
        reload()
        setMounted(true)
      }, RECOVER_DELAY_MS)
      return () => clearTimeout(timer)
    }, [active, failed, mounted, reload])

    useEffect(() => {
      if (active || !mounted || Platform.OS !== 'android') return
      const timer = setTimeout(() => {
        resetSessionRef.current()
        setMounted(false)
      }, RELEASE_WHEN_HIDDEN_MS)
      return () => clearTimeout(timer)
    }, [active, mounted])

    useEffect(() => {
      if (!active || !mounted || failed) return
      const timer = setTimeout(() => {
        if (!readyRef.current) setFailed(true)
      }, READY_TIMEOUT_MS)
      return () => clearTimeout(timer)
    }, [active, failed, mounted, reloadKey])

    useEffect(() => {
      if (pushTimerRef.current) return
      pushTimerRef.current = setTimeout(() => {
        pushTimerRef.current = null
        pushNow()
      }, PUSH_INTERVAL_MS)
    }, [pushNow, serializedState])

    useEffect(() => {
      if (!active) return
      pushNow()
      const timer = setTimeout(() => inject(leafletInvalidateSizeScript()), 50)
      return () => clearTimeout(timer)
    }, [active, inject, pushNow])

    useEffect(() => {
      pushNow()
      recenter()
    }, [pushNow, recenter, recenterToken])

    useOnAppActive(() => inject(leafletInvalidateSizeScript()))

    useEffect(() => () => resetSessionRef.current(), [])

    useImperativeHandle(
      ref,
      () => ({
        captureJpeg: () =>
          new Promise<string>((resolve, reject) => {
            if (!readyRef.current || pendingCaptureRef.current) {
              reject(new Error(copy.map.retrySoon))
              return
            }
            pushNow()
            const timer = setTimeout(
              () => settleCapture()?.reject(new Error(copy.map.retrySoon)),
              CAPTURE_TIMEOUT_MS
            )
            pendingCaptureRef.current = { resolve, reject, timer }
            inject(leafletCaptureScript())
          }),
      }),
      [copy.map.retrySoon, inject, pushNow, settleCapture]
    )

    const onAimDropped = async (lat: number, lon: number) => {
      const accepted = await onAimDragEndRef.current?.(lat, lon)
      if (accepted) return
      lastPushRef.current = ''
      pushNow()
    }

    const onMessage = (data: string) => {
      const message = parseLeafletMapMessage(data)
      switch (message?.type) {
        case 'ready':
          readyRef.current = true
          lastPushRef.current = ''
          pushNow()
          inject(leafletInvalidateSizeScript())
          return
        case 'tiles':
          setTilesAvailable(message.available)
          return
        case 'follow':
          setFollowing(message.following)
          return
        case 'aim-drag-end':
          void onAimDropped(message.lat, message.lon)
          return
        case 'map-snapshot-error':
          warn('Map snapshot failed', message.message)
          settleCapture()?.reject(new Error(copy.map.retrySoon))
          return
        case 'map-snapshot': {
          const pending = settleCapture()
          if (!pending) return
          writeJpegDataUrl(message.dataUrl).then(pending.resolve, error => {
            warn('Map snapshot write failed', error)
            pending.reject(new Error(copy.map.retrySoon))
          })
        }
      }
    }

    if (failed) {
      return (
        <View
          style={[
            StyleSheet.absoluteFill,
            {
              alignItems: 'center',
              justifyContent: 'center',
              paddingHorizontal: 24,
              gap: 16,
            },
          ]}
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
            {copy.map.unavailable}
          </Text>
          <Button
            label={copy.map.reload}
            onPress={() => {
              crashesRef.current = []
              reload()
              setMounted(true)
            }}
            style={{ alignSelf: 'stretch' }}
          />
        </View>
      )
    }

    return (
      <View
        style={StyleSheet.absoluteFill}
        onLayout={() => inject(leafletInvalidateSizeScript())}
      >
        {mounted ? (
          <WebView
            key={reloadKey}
            ref={webRef}
            style={StyleSheet.absoluteFill}
            originWhitelist={ORIGIN_WHITELIST}
            source={source}
            onError={() => setFailed(true)}
            onRenderProcessGone={onRendererGone}
            onContentProcessDidTerminate={onRendererGone}
            onShouldStartLoadWithRequest={request =>
              isMapDocumentUrl(request.url)
            }
            onMessage={event => onMessage(event.nativeEvent.data)}
            setSupportMultipleWindows={false}
            setBuiltInZoomControls={false}
            nestedScrollEnabled
            scrollEnabled={false}
            overScrollMode="never"
            forceDarkOn={false}
            textZoom={100}
            applicationNameForUserAgent="AIBCamera"
          />
        ) : null}

        <View
          pointerEvents="box-none"
          style={{
            position: 'absolute',
            left: 12,
            right: 12,
            bottom: 56,
            flexDirection: 'row',
            alignItems: 'flex-end',
            justifyContent: 'flex-end',
            gap: 12,
          }}
        >
          {tilesAvailable ? null : (
            <View
              pointerEvents="none"
              style={{
                flex: 1,
                borderRadius: radii.sm,
                backgroundColor: colors.surface,
                paddingHorizontal: 12,
                paddingVertical: 8,
              }}
            >
              <Text
                style={{
                  fontFamily: fonts.medium,
                  fontSize: 13,
                  lineHeight: 18,
                  color: colors.fg,
                }}
              >
                {copy.map.tilesOffline}
              </Text>
            </View>
          )}
          {following ? null : (
            <IconButton
              name="mapPin"
              accessibilityLabel={copy.map.recenter}
              onPress={recenter}
            />
          )}
        </View>
      </View>
    )
  }
)
