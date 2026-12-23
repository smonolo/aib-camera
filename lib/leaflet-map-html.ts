import { LEAFLET_CSS, LEAFLET_JS } from './leaflet-vendor.generated'

export type LeafletMapState = {
  focusLat: number
  focusLon: number
  liveLat: number | null
  liveLon: number | null
  heading: number | null
  isAimedTarget: boolean
  aimedTitle: string
}

type LeafletMapHtmlOptions = LeafletMapState & {
  zoom?: number
}

const TILE_URL = 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png'
export const MAP_ATTRIBUTION_HEIGHT = 16
export const MAP_ATTRIBUTION =
  '© OpenStreetMap · SRTM · © OpenTopoMap (CC-BY-SA)'

function inlineJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c')
}

const PAGE_CSS = `
  :root { color-scheme: only light; }
  html, body, #map { margin: 0; height: 100%; width: 100%; background: #e5e5e5; }
  .leaflet-control-attribution {
    font-size: 9px !important;
    line-height: 1.2 !important;
    padding: 1px 10px 2px 6px !important;
    margin: 0 !important;
    background: rgba(255,255,255,0.7) !important;
    color: rgba(0,0,0,0.65) !important;
    pointer-events: none !important;
    white-space: nowrap;
  }
  .aib-div-icon { background: transparent !important; border: none !important; }
  .user-puck { width: 36px; height: 36px; position: relative; }
  .user-cone {
    position: absolute;
    left: 50%;
    top: 2px;
    width: 0;
    height: 0;
    margin-left: -7px;
    border-left: 7px solid transparent;
    border-right: 7px solid transparent;
    border-bottom: 14px solid rgba(37, 99, 235, 0.85);
    transform-origin: 50% 16px;
  }
  .user-dot {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 14px;
    height: 14px;
    margin-left: -9px;
    margin-top: -9px;
    border-radius: 50%;
    background: #2563eb;
    border: 2px solid #ffffff;
    box-shadow: 0 0 0 1px rgba(37, 99, 235, 0.35);
  }
  .aim-hit { width: 48px; height: 48px; position: relative; }
  .aim-pin {
    position: absolute;
    left: 50%;
    bottom: 5px;
    width: 22px;
    height: 22px;
    margin-left: -13px;
    border-radius: 50% 50% 50% 0;
    background: #AF2525;
    transform: rotate(-45deg);
    border: 2px solid #ffffff;
    box-shadow: 0 1px 4px rgba(0,0,0,0.35);
  }
`

const PAGE_JS = `
  var RETRY_MS = 20000;
  var STALL_MS = 10000;
  var lastTilesAvailable = null;
  var stallTimer = null;
  var evaluateTimer = null;
  var following = true;
  var userMarker = null;
  var aimMarker = null;
  var aimDragging = false;

  function postMessage(payload) {
    if (!window.ReactNativeWebView || !window.ReactNativeWebView.postMessage) return;
    window.ReactNativeWebView.postMessage(JSON.stringify(payload));
  }

  var map = L.map('map', {
    zoomControl: false,
    attributionControl: false,
    fadeAnimation: false,
    zoomAnimation: true
  });
  L.control.attribution({ prefix: false }).addTo(map);

  var isRetina = !!L.Browser.retina;
  var tiles = L.tileLayer(config.tileUrl, {
    maxZoom: isRetina ? 19 : 18,
    maxNativeZoom: isRetina ? 16 : 17,
    minZoom: 2,
    detectRetina: true,
    keepBuffer: 2,
    updateWhenIdle: true,
    updateWhenZooming: false,
    updateInterval: 200,
    crossOrigin: true,
    attribution: config.attribution
  });

  function tileImages(selector) {
    return Array.prototype.slice.call(
      document.querySelectorAll('.leaflet-tile-pane img' + selector)
    );
  }

  function failedTiles() {
    return tileImages('.leaflet-tile:not(.leaflet-tile-loaded)').filter(function(tile) {
      return tile._aibFailed;
    });
  }

  function evaluateTiles(stalled) {
    var loaded = tileImages('.leaflet-tile-loaded').length;
    if (!loaded && !stalled && !failedTiles().length) return;
    var available = loaded > 0;
    if (available === lastTilesAvailable) return;
    lastTilesAvailable = available;
    postMessage({ type: 'tiles', available: available });
  }

  function scheduleEvaluate() {
    if (evaluateTimer) return;
    evaluateTimer = setTimeout(function() {
      evaluateTimer = null;
      evaluateTiles(false);
    }, 250);
  }

  function retryFailedTiles() {
    failedTiles().forEach(function(tile) {
      tile._aibFailed = false;
      tile.src = tile._aibUrl;
    });
  }

  tiles.on('tileloadstart', function(event) {
    event.tile._aibUrl = event.tile.src;
  });
  tiles.on('tileerror', function(event) {
    event.tile._aibFailed = true;
    scheduleEvaluate();
  });
  tiles.on('tileload', scheduleEvaluate);
  tiles.on('loading', function() {
    clearTimeout(stallTimer);
    stallTimer = setTimeout(function() { evaluateTiles(true); }, STALL_MS);
  });
  tiles.on('load', function() {
    clearTimeout(stallTimer);
    scheduleEvaluate();
  });
  window.addEventListener('online', retryFailedTiles);
  setTimeout(retryFailedTiles, 1500);
  setInterval(function() {
    if (!document.hidden) retryFailedTiles();
  }, RETRY_MS);

  map.setView([state.focusLat, state.focusLon], config.zoom);
  tiles.addTo(map);

  var userIcon = L.divIcon({
    className: 'aib-div-icon',
    html: '<div class="user-puck"><div class="user-cone" id="user-cone"></div><div class="user-dot"></div></div>',
    iconSize: [36, 36],
    iconAnchor: [18, 18]
  });
  var aimIcon = L.divIcon({
    className: 'aib-div-icon',
    html: '<div class="aim-hit"><div class="aim-pin"></div></div>',
    iconSize: [48, 48],
    iconAnchor: [24, 48]
  });

  function setFollowing(next) {
    if (following === next) return;
    following = next;
    postMessage({ type: 'follow', following: next });
  }

  map.on('dragstart', function() { setFollowing(false); });

  function hasHeading() {
    return typeof state.heading === 'number' && isFinite(state.heading);
  }

  function applyHeading() {
    var cone = document.getElementById('user-cone');
    if (!cone) return;
    cone.style.visibility = hasHeading() ? 'visible' : 'hidden';
    if (hasHeading()) cone.style.transform = 'rotate(' + state.heading + 'deg)';
  }

  function bindAimDrag(marker) {
    marker.on('dragstart', function() {
      aimDragging = true;
      setFollowing(false);
      map.dragging.disable();
    });
    marker.on('dragend', function(event) {
      aimDragging = false;
      map.dragging.enable();
      var ll = event.target.getLatLng().wrap();
      state.focusLat = ll.lat;
      state.focusLon = ll.lng;
      postMessage({ type: 'aim-drag-end', lat: ll.lat, lon: ll.lng });
    });
  }

  function syncMarkers() {
    if (state.liveLat != null && state.liveLon != null) {
      if (!userMarker) {
        userMarker = L.marker([state.liveLat, state.liveLon], {
          icon: userIcon,
          interactive: false,
          keyboard: false
        }).addTo(map);
      } else {
        userMarker.setLatLng([state.liveLat, state.liveLon]);
      }
      applyHeading();
    } else if (userMarker) {
      map.removeLayer(userMarker);
      userMarker = null;
    }

    if (state.isAimedTarget) {
      if (!aimMarker) {
        aimMarker = L.marker([state.focusLat, state.focusLon], {
          icon: aimIcon,
          title: state.aimedTitle || '',
          draggable: true,
          autoPan: false,
          zIndexOffset: 600
        }).addTo(map);
        bindAimDrag(aimMarker);
      } else if (!aimDragging) {
        aimMarker.setLatLng([state.focusLat, state.focusLon]);
      }
    } else if (aimMarker) {
      map.removeLayer(aimMarker);
      aimMarker = null;
      if (aimDragging) map.dragging.enable();
      aimDragging = false;
    }
  }

  window.updateFieldMap = function(next) {
    var moved = next.focusLat !== state.focusLat || next.focusLon !== state.focusLon;
    state = Object.assign({}, state, next);
    syncMarkers();
    if (moved && following && !aimDragging) {
      map.panTo([state.focusLat, state.focusLon], { animate: false });
    }
  };

  window.recenterFieldMap = function(lat, lon, zoom) {
    if (aimDragging) return;
    setFollowing(true);
    map.setView([lat, lon], zoom == null ? map.getZoom() : zoom, { animate: true });
  };

  window.invalidateFieldMapSize = function() {
    map.invalidateSize({ animate: false });
    if (following && !aimDragging) {
      map.setView([state.focusLat, state.focusLon], map.getZoom(), { animate: false });
    }
    retryFailedTiles();
  };

  window.addEventListener('resize', window.invalidateFieldMapSize);

  function drawUser(ctx) {
    if (!userMarker) return;
    var point = map.latLngToContainerPoint(userMarker.getLatLng());
    ctx.save();
    ctx.translate(point.x, point.y);
    if (hasHeading()) {
      ctx.save();
      ctx.rotate(state.heading * Math.PI / 180);
      ctx.fillStyle = 'rgba(37, 99, 235, 0.85)';
      ctx.beginPath();
      ctx.moveTo(0, -16);
      ctx.lineTo(7, -2);
      ctx.lineTo(-7, -2);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.arc(0, 0, 8, 0, Math.PI * 2);
    ctx.fillStyle = '#2563eb';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.restore();
  }

  function drawAim(ctx) {
    if (!aimMarker) return;
    var point = map.latLngToContainerPoint(aimMarker.getLatLng());
    ctx.save();
    ctx.translate(point.x, point.y);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-8.5, -9.5);
    ctx.arc(0, -18, 12, Math.PI * 0.75, Math.PI * 0.25);
    ctx.closePath();
    ctx.fillStyle = '#AF2525';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
    ctx.restore();
  }

  function drawAttribution(ctx, width, height) {
    ctx.font = '9px sans-serif';
    ctx.textBaseline = 'middle';
    var textWidth = ctx.measureText(config.attribution).width;
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fillRect(width - textWidth - 8, height - 13, textWidth + 8, 13);
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillText(config.attribution, width - textWidth - 4, height - 6.5);
  }

  window.captureFieldMap = function() {
    try {
      var bounds = document.getElementById('map').getBoundingClientRect();
      if (bounds.width < 1 || bounds.height < 1) throw new Error('map has no size');
      var scale = Math.min(2, window.devicePixelRatio || 1);
      var canvas = document.createElement('canvas');
      canvas.width = Math.round(bounds.width * scale);
      canvas.height = Math.round(bounds.height * scale);
      var ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('canvas unavailable');
      ctx.scale(scale, scale);
      ctx.fillStyle = '#e5e5e5';
      ctx.fillRect(0, 0, bounds.width, bounds.height);
      tileImages('.leaflet-tile-loaded').forEach(function(tile) {
        var rect = tile.getBoundingClientRect();
        if (rect.right <= bounds.left || rect.left >= bounds.right) return;
        if (rect.bottom <= bounds.top || rect.top >= bounds.bottom) return;
        ctx.drawImage(tile, rect.left - bounds.left, rect.top - bounds.top, rect.width, rect.height);
      });
      drawUser(ctx);
      drawAim(ctx);
      drawAttribution(ctx, bounds.width, bounds.height);
      postMessage({ type: 'map-snapshot', dataUrl: canvas.toDataURL('image/jpeg', 0.92) });
    } catch (error) {
      postMessage({
        type: 'map-snapshot-error',
        message: String((error && error.message) || 'snapshot failed')
      });
    }
  };

  syncMarkers();
  postMessage({ type: 'ready' });
`

export function buildLeafletMapHtml(options: LeafletMapHtmlOptions): string {
  const { zoom = 15, ...state } = options
  const config = { zoom, tileUrl: TILE_URL, attribution: MAP_ATTRIBUTION }

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="color-scheme" content="only light" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
<style>${LEAFLET_CSS}</style>
<style>${PAGE_CSS}</style>
</head>
<body>
<div id="map"></div>
<script>${LEAFLET_JS}</script>
<script>
(function() {
  var state = ${inlineJson(state)};
  var config = ${inlineJson(config)};
${PAGE_JS}
})();
</script>
</body>
</html>`
}

export function leafletUpdateScript(payload: LeafletMapState): string {
  return `window.updateFieldMap && window.updateFieldMap(${JSON.stringify(payload)}); true;`
}

export function leafletRecenterScript(
  lat: number,
  lon: number,
  zoom?: number
): string {
  const z = zoom == null ? 'null' : String(zoom)
  return `window.recenterFieldMap && window.recenterFieldMap(${lat}, ${lon}, ${z}); true;`
}

export function leafletInvalidateSizeScript(): string {
  return `window.invalidateFieldMapSize && window.invalidateFieldMapSize(); true;`
}

export function leafletCaptureScript(): string {
  return `window.captureFieldMap && window.captureFieldMap(); true;`
}

export type LeafletMapMessage =
  | { type: 'ready' }
  | { type: 'tiles'; available: boolean }
  | { type: 'follow'; following: boolean }
  | { type: 'aim-drag-end'; lat: number; lon: number }
  | { type: 'map-snapshot'; dataUrl: string }
  | { type: 'map-snapshot-error'; message: string }

export function parseLeafletMapMessage(raw: string): LeafletMapMessage | null {
  try {
    const parsed = JSON.parse(raw) as {
      type?: unknown
      lat?: unknown
      lon?: unknown
      dataUrl?: unknown
      message?: unknown
      available?: unknown
      following?: unknown
    }
    if (parsed.type === 'ready') return { type: 'ready' }
    if (parsed.type === 'tiles') {
      return { type: 'tiles', available: parsed.available === true }
    }
    if (parsed.type === 'follow') {
      return { type: 'follow', following: parsed.following === true }
    }
    if (parsed.type === 'aim-drag-end') {
      if (typeof parsed.lat !== 'number' || typeof parsed.lon !== 'number') {
        return null
      }
      if (!Number.isFinite(parsed.lat) || !Number.isFinite(parsed.lon)) {
        return null
      }
      return { type: 'aim-drag-end', lat: parsed.lat, lon: parsed.lon }
    }
    if (parsed.type === 'map-snapshot') {
      if (typeof parsed.dataUrl !== 'string' || parsed.dataUrl.length === 0) {
        return null
      }
      return { type: 'map-snapshot', dataUrl: parsed.dataUrl }
    }
    if (parsed.type === 'map-snapshot-error') {
      return {
        type: 'map-snapshot-error',
        message:
          typeof parsed.message === 'string' && parsed.message
            ? parsed.message
            : 'snapshot failed',
      }
    }
    return null
  } catch {
    return null
  }
}
