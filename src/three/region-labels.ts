// HTML labels of the regions on a GlobeViewer: one element per region that has cells, at its snapped centroid
// (src/map/regions.ts), hidden while the centroid faces away from the camera.
// Contract: mountRegionLabels(viewer, host, source) adds a layer to host (the globe's wrapper, position: relative)
// and returns { refresh, dispose }. refresh() rebuilds the labels from source() (call it after region changes);
// positions follow every rendered frame through viewer.onRender, so labels cost nothing while the globe is idle.
// Test hook: every label carries data-region-label="<id>".
import type { GlobeViewer } from '../globe/viewer';
import type { RegionStat } from '../map';
import { el } from '../ui/views/common';
import type { Region } from '../world';

export interface LabelSource {
  regions: readonly Region[];
  stats: ReadonlyMap<number, RegionStat>;
}

export function mountRegionLabels(viewer: GlobeViewer, host: HTMLElement, source: () => LabelSource) {
  const layer = el('div', 'region-labels');
  host.append(layer);
  let labels: { node: HTMLElement; lat: number; lon: number }[] = [];

  function place(): void {
    for (const l of labels) {
      const p = viewer.project(l.lat, l.lon);
      l.node.style.display = p.front ? '' : 'none';
      if (p.front) l.node.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) translate(-50%, -50%)`;
    }
  }

  function refresh(): void {
    const { regions, stats } = source();
    layer.replaceChildren();
    labels = [];
    for (const r of regions) {
      const st = stats.get(r.index);
      if (!st) continue;
      const node = el('span', 'region-label', r.name);
      node.dataset.regionLabel = r.id;
      layer.append(node);
      labels.push({ node, lat: st.latDeg, lon: st.lonDeg });
    }
    place();
  }

  const off = viewer.onRender(place);
  return {
    refresh,
    dispose(): void {
      off();
      layer.remove();
    },
  };
}
