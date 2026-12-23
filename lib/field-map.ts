import type { LeafletMapState } from './leaflet-map-html'

export type FieldMapProps = LeafletMapState & {
  active: boolean
  recenterToken: string
  onAimDragEnd?: (lat: number, lon: number) => Promise<boolean>
}
