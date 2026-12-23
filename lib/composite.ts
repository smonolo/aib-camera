import { File } from 'expo-file-system'
import {
  FontWeight,
  ImageFormat,
  Skia,
  type SkCanvas,
  type SkFont,
  type SkPaint,
  type SkTypeface,
} from '@shopify/react-native-skia'
import { Image } from 'react-native'

import { STAMP_FONT_ASSET } from './fonts'
import { t } from './i18n'
import { capturesDirectory, uniqueCaptureFilename } from './persist-photo'
import {
  stampLayoutMetrics,
  stampReferenceSize,
  wrapTextToWidth,
} from './stamp'
import type { StampSettings } from './types'

export type StampBurnInContent = {
  infoLines: string[]
  customLines: string[]
}

let stampTypefacePromise: Promise<SkTypeface | null> | null = null

function loadStampTypeface(): Promise<SkTypeface | null> {
  if (!stampTypefacePromise) {
    stampTypefacePromise = (async () => {
      try {
        const resolved = Image.resolveAssetSource(STAMP_FONT_ASSET)
        if (!resolved?.uri) return null
        const data = await Skia.Data.fromURI(resolved.uri)
        return Skia.Typeface.MakeFreeTypeFaceFromData(data)
      } catch {
        return null
      }
    })()
  }
  return stampTypefacePromise
}

function systemFont(size: number): SkFont {
  const mgr = Skia.FontMgr.System()
  const style = { weight: FontWeight.SemiBold }
  const typeface =
    mgr.matchFamilyStyle('Helvetica', style) ??
    mgr.matchFamilyStyle('sans-serif', style) ??
    mgr.matchFamilyStyle('Roboto', style)
  return Skia.Font(typeface, size)
}

async function resolveFont(size: number): Promise<SkFont> {
  const typeface = await loadStampTypeface()
  if (typeface) return Skia.Font(typeface, size)
  return systemFont(size)
}

function drawStampBox({
  canvas,
  font,
  lines,
  originX,
  originY,
  blockWidth,
  boxPadX,
  boxPadY,
  fontSize,
  lineGap,
  scale,
  bgAlpha,
  backgroundColor,
  textPaint,
  shadowPaint,
}: {
  canvas: SkCanvas
  font: SkFont
  lines: string[]
  originX: number
  originY: number
  blockWidth: number
  boxPadX: number
  boxPadY: number
  fontSize: number
  lineGap: number
  scale: number
  bgAlpha: number
  backgroundColor: string
  textPaint: SkPaint
  shadowPaint: SkPaint
}): number {
  if (lines.length === 0) return 0

  const textMaxWidth = Math.max(1, blockWidth - boxPadX * 2)
  const measure = (value: string) => font.measureText(value).width
  const wrappedLines = lines.flatMap(line =>
    wrapTextToWidth(line, textMaxWidth, measure)
  )

  const textHeight =
    wrappedLines.length * fontSize +
    Math.max(0, wrappedLines.length - 1) * lineGap
  const blockHeight = textHeight + boxPadY * 2

  if (bgAlpha > 0) {
    const bgPaint = Skia.Paint()
    try {
      bgPaint.setColor(Skia.Color(backgroundColor))
      if (bgAlpha < 1) bgPaint.setAlphaf(bgAlpha)
      const rr = Skia.RRectXY(
        Skia.XYWHRect(originX, originY, blockWidth, blockHeight),
        Math.round(14 * scale),
        Math.round(14 * scale)
      )
      canvas.drawRRect(rr, bgPaint)
    } finally {
      disposeSkia(bgPaint)
    }
  }

  wrappedLines.forEach((line, index) => {
    const y = originY + boxPadY + fontSize + index * (fontSize + lineGap)
    const x = originX + boxPadX
    if (bgAlpha < 0.55) {
      canvas.drawText(line, x + 1.5 * scale, y + 1.5 * scale, shadowPaint, font)
    }
    canvas.drawText(line, x, y, textPaint, font)
  })

  return blockHeight
}

export type CompositeStampOptions = {
  minScale?: number
  referenceMultiplier?: number
  textColor?: string
  shadowColor?: string
  backgroundColor?: string
  backgroundAlpha?: number
  bottomInsetRatio?: number
}

async function paintStampOnCanvas(
  canvas: SkCanvas,
  width: number,
  height: number,
  content: StampBurnInContent,
  settings: StampSettings,
  options?: CompositeStampOptions
): Promise<void> {
  const multiplier = options?.referenceMultiplier ?? 1
  const reference = Math.max(
    1,
    stampReferenceSize(width, height) * Math.max(0.25, Math.min(1, multiplier))
  )
  const metrics = stampLayoutMetrics(reference, settings, {
    minScale: options?.minScale ?? 1,
  })
  const {
    scale,
    fontSize,
    lineGap,
    edgePad,
    boxPadX,
    boxPadY,
    bgAlpha: settingsBgAlpha,
  } = metrics
  const bgAlpha = options?.backgroundAlpha ?? settingsBgAlpha
  const backgroundColor = options?.backgroundColor ?? '#000000'
  const font = await resolveFont(fontSize)
  const blockWidth = Math.max(1, reference - edgePad * 2)

  const textPaint = Skia.Paint()
  textPaint.setColor(Skia.Color(options?.textColor ?? '#FFFFFF'))

  const shadowPaint = Skia.Paint()
  shadowPaint.setColor(Skia.Color(options?.shadowColor ?? 'rgba(0,0,0,0.85)'))

  try {
    const boxArgs = {
      canvas,
      font,
      originX: edgePad,
      blockWidth,
      boxPadX,
      boxPadY,
      fontSize,
      lineGap,
      scale,
      bgAlpha,
      backgroundColor,
      textPaint,
      shadowPaint,
    }

    drawStampBox({
      ...boxArgs,
      lines: content.infoLines,
      originY: edgePad,
    })

    if (content.customLines.length > 0) {
      const textMaxWidth = Math.max(1, blockWidth - boxPadX * 2)
      const measure = (value: string) => font.measureText(value).width
      const wrappedCustom = content.customLines.flatMap(line =>
        wrapTextToWidth(line, textMaxWidth, measure)
      )
      const customTextHeight =
        wrappedCustom.length * fontSize +
        Math.max(0, wrappedCustom.length - 1) * lineGap
      const customBlockHeight = customTextHeight + boxPadY * 2

      drawStampBox({
        ...boxArgs,
        lines: content.customLines,
        originY:
          height * (1 - (options?.bottomInsetRatio ?? 0)) -
          edgePad -
          customBlockHeight,
      })
    }
  } finally {
    disposeSkia(shadowPaint)
    disposeSkia(textPaint)
    disposeSkia(font)
  }
}

function disposeSkia(resource: unknown): void {
  if (
    resource != null &&
    typeof resource === 'object' &&
    'dispose' in resource &&
    typeof (resource as { dispose?: unknown }).dispose === 'function'
  ) {
    try {
      ;(resource as { dispose: () => void }).dispose()
    } catch {}
  }
}

const MAX_COMPOSITE_EDGE = 3840

export function compositeOutputSize(
  width: number,
  height: number,
  maxEdge = MAX_COMPOSITE_EDGE
): { width: number; height: number } {
  const safeW = Math.max(1, Math.round(width))
  const safeH = Math.max(1, Math.round(height))
  const longest = Math.max(safeW, safeH)
  if (longest <= maxEdge) return { width: safeW, height: safeH }
  const ratio = maxEdge / longest
  return {
    width: Math.max(1, Math.round(safeW * ratio)),
    height: Math.max(1, Math.round(safeH * ratio)),
  }
}

export async function compositeStampOntoPhoto(
  photoUri: string,
  content: StampBurnInContent,
  settings: StampSettings,
  options?: CompositeStampOptions
): Promise<string> {
  let data: Awaited<ReturnType<typeof Skia.Data.fromURI>> | null = null
  let image: ReturnType<typeof Skia.Image.MakeImageFromEncoded> | null = null
  let surface: ReturnType<typeof Skia.Surface.MakeOffscreen> | null = null
  let snapshot: ReturnType<
    NonNullable<
      ReturnType<typeof Skia.Surface.MakeOffscreen>
    >['makeImageSnapshot']
  > | null = null

  try {
    data = await Skia.Data.fromURI(photoUri)
    image = Skia.Image.MakeImageFromEncoded(data)
    if (!image) {
      throw new Error(t().composite.loadFailed)
    }

    const srcWidth = image.width()
    const srcHeight = image.height()
    const { width, height } = compositeOutputSize(srcWidth, srcHeight)
    surface =
      Skia.Surface.MakeOffscreen(width, height) ??
      Skia.Surface.Make(width, height)
    if (!surface) {
      throw new Error(t().composite.surfaceFailed)
    }

    const canvas = surface.getCanvas()
    if (width === srcWidth && height === srcHeight) {
      canvas.drawImage(image, 0, 0)
    } else {
      const imagePaint = Skia.Paint()
      try {
        canvas.drawImageRect(
          image,
          Skia.XYWHRect(0, 0, srcWidth, srcHeight),
          Skia.XYWHRect(0, 0, width, height),
          imagePaint
        )
      } finally {
        disposeSkia(imagePaint)
      }
    }
    await paintStampOnCanvas(canvas, width, height, content, settings, options)

    snapshot = surface.makeImageSnapshot()
    const encoded = snapshot.encodeToBytes(ImageFormat.JPEG, 92)
    if (!encoded?.length) {
      throw new Error(t().composite.surfaceFailed)
    }

    const outFile = new File(capturesDirectory(), uniqueCaptureFilename())
    outFile.create({ overwrite: true })
    await outFile.write(encoded)
    if (!outFile.exists) {
      throw new Error(t().composite.surfaceFailed)
    }

    return outFile.uri
  } finally {
    disposeSkia(snapshot)
    disposeSkia(surface)
    disposeSkia(image)
    disposeSkia(data)
  }
}
