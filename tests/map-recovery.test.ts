import { isMapDocumentUrl, registerRendererCrash } from '@/lib/map-recovery'

describe('registerRendererCrash', () => {
  it('stops recovering after repeated crashes in a minute', () => {
    let crashes: number[] = []
    const outcomes = [0, 1000, 2000, 3000].map(at => {
      const result = registerRendererCrash(crashes, at)
      crashes = result.crashes
      return result.canRecover
    })
    expect(outcomes).toEqual([true, true, true, false])
  })

  it('forgets old crashes', () => {
    expect(registerRendererCrash([0, 1000, 2000], 120_000)).toEqual({
      crashes: [120_000],
      canRecover: true,
    })
  })
})

describe('isMapDocumentUrl', () => {
  it('only allows the bundled page', () => {
    expect(isMapDocumentUrl('about:blank')).toBe(true)
    expect(isMapDocumentUrl('data:text/html;base64,')).toBe(true)
    expect(isMapDocumentUrl('https://leafletjs.com')).toBe(false)
    expect(isMapDocumentUrl('intent://x')).toBe(false)
  })
})
