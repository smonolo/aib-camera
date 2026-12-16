import { compositeOutputSize } from '@/lib/composite'

jest.mock('@shopify/react-native-skia', () => ({
  FontWeight: { SemiBold: 600 },
  ImageFormat: { JPEG: 3 },
  Skia: {},
}))

jest.mock('expo-file-system', () => ({
  Directory: jest.fn(),
  File: jest.fn(),
  Paths: { document: 'file:///docs' },
}))

describe('compositeOutputSize', () => {
  it('keeps dimensions unchanged when within the max edge', () => {
    expect(compositeOutputSize(3024, 2268)).toEqual({
      width: 3024,
      height: 2268,
    })
    expect(compositeOutputSize(3840, 2160)).toEqual({
      width: 3840,
      height: 2160,
    })
  })

  it('downscales oversized photos proportionally to stay under GPU texture limits', () => {
    expect(compositeOutputSize(8000, 6000)).toEqual({
      width: 3840,
      height: 2880,
    })
    expect(compositeOutputSize(3000, 4000)).toEqual({
      width: 2880,
      height: 3840,
    })
  })
})
