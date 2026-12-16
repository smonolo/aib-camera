import {
  decodeDataUrlBase64,
  extractDataUrlBase64,
  writeJpegDataUrl,
} from '@/lib/map-snapshot'

const mockCreate = jest.fn()
const mockWrite = jest.fn(async () => undefined)

jest.mock('expo-file-system', () => ({
  Paths: { cache: 'file:///cache' },
  File: jest.fn().mockImplementation((_dir: string, name: string) => ({
    uri: `file:///cache/${name}`,
    create: mockCreate,
    write: mockWrite,
  })),
}))

describe('extractDataUrlBase64 & decodeDataUrlBase64', () => {
  it('extracts and decodes a JPEG data URL', () => {
    expect(extractDataUrlBase64('data:image/jpeg;base64,aGVsbG8=')).toBe(
      'aGVsbG8='
    )
    const bytes = decodeDataUrlBase64('data:image/jpeg;base64,aGVsbG8=')
    expect(Array.from(bytes)).toEqual([104, 101, 108, 108, 111])
  })

  it('rejects invalid payloads', () => {
    expect(() => decodeDataUrlBase64('not-a-data-url')).toThrow(
      'Invalid image data URL'
    )
    expect(() => decodeDataUrlBase64('data:image/jpeg;base64,')).toThrow(
      'Invalid image data URL'
    )
  })
})

describe('writeJpegDataUrl', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('writes base64 directly to a cache JPEG file', async () => {
    const uri = await writeJpegDataUrl('data:image/jpeg;base64,aGVsbG8=')
    expect(uri).toMatch(/^file:\/\/\/cache\/aib-map-\d+\.jpg$/)
    expect(mockCreate).toHaveBeenCalledWith({ overwrite: true })
    expect(mockWrite).toHaveBeenCalledWith('aGVsbG8=', { encoding: 'base64' })
  })
})
