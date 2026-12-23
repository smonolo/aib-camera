const CRASH_WINDOW_MS = 60_000
const MAX_CRASHES_IN_WINDOW = 3

export function registerRendererCrash(
  previous: number[],
  now = Date.now()
): { crashes: number[]; canRecover: boolean } {
  const crashes = [...previous.filter(at => now - at < CRASH_WINDOW_MS), now]
  return { crashes, canRecover: crashes.length <= MAX_CRASHES_IN_WINDOW }
}

export function isMapDocumentUrl(url: string): boolean {
  return url === '' || url.startsWith('about:') || url.startsWith('data:')
}
