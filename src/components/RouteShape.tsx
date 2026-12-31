import { segments } from "@/lib/route";
import type { CardioPoint } from "@/types/gym";

/** Forma del recorrido, sin mapa de fondo. */
export default function RouteShape({ points, className }: { points: CardioPoint[]; className?: string }) {
  if (!points.length) return null;
  const lats = points.map((p) => p.latitude), lons = points.map((p) => p.longitude);
  const minLat = Math.min(...lats), maxLat = Math.max(...lats), minLon = Math.min(...lons), maxLon = Math.max(...lons);
  const squeeze = Math.cos((minLat + maxLat) / 2 * Math.PI / 180), width = (maxLon - minLon) * squeeze, height = maxLat - minLat;
  const factor = Math.min(84 / Math.max(width, 1e-6), 84 / Math.max(height, 1e-6));
  const xy = (p: CardioPoint) => `${(50 + ((p.longitude - minLon) * squeeze - width / 2) * factor).toFixed(1)},${(50 - (p.latitude - minLat - height / 2) * factor).toFixed(1)}`;
  return <svg viewBox="0 0 100 100" className={className} role="img" aria-label="Forma del recorrido">
    {segments(points).map((s, i) => <polyline key={i} points={s.map(xy).join(" ")} fill="none" stroke="#0f8f58" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />)}
  </svg>;
}
