"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import { segments } from "@/lib/route";
import type { CardioPoint } from "@/types/gym";
import RouteShape from "./RouteShape";
import css from "./Route.module.css";

// OpenFreeMap: mapa abierto sobre datos de OpenStreetMap, sin clave. La atribución la muestra el propio mapa.
const STYLE = "https://tiles.openfreemap.org/styles/liberty";
const line = (points: CardioPoint[]) => ({ type: "Feature" as const, properties: {}, geometry: { type: "MultiLineString" as const, coordinates: segments(points).filter((s) => s.length > 1).map((s) => s.map((p) => [p.longitude, p.latitude])) } });

/** Mapa con el recorrido. En vivo sigue a la persona; con `whole` muestra la salida completa. Sin internet queda la forma dibujada. */
export default function RouteMap({ points, here, whole = false }: { points: CardioPoint[]; here?: { latitude: number; longitude: number } | null; whole?: boolean }) {
  const box = useRef<HTMLDivElement>(null), map = useRef<maplibregl.Map | null>(null), marker = useRef<maplibregl.Marker | null>(null);
  const [ready, setReady] = useState(false), [failed, setFailed] = useState(false), [follow, setFollow] = useState(true);
  const placed = useRef(false);
  const start = useEffectEvent(() => {
    const at = here ?? points.at(-1);
    return at ? [at.longitude, at.latitude] as [number, number] : [-58.44, -34.61] as [number, number];
  });

  useEffect(() => {
    if (!box.current) return;
    let created: maplibregl.Map;
    try {
      created = new maplibregl.Map({ container: box.current, style: STYLE, center: start(), zoom: 15, pitchWithRotate: false, dragRotate: false, attributionControl: { compact: true } });
    } catch { const timer = window.setTimeout(() => setFailed(true), 0); return () => window.clearTimeout(timer); }
    map.current = created;
    created.touchZoomRotate.disableRotation();
    // Si el fondo no carga, igual se ve la forma del recorrido.
    const late = window.setTimeout(() => setFailed(true), 12000);
    created.on("load", () => {
      window.clearTimeout(late);
      created.addSource("route", { type: "geojson", data: line([]) });
      created.addLayer({ id: "route-edge", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#ffffff", "line-width": 9 } });
      created.addLayer({ id: "route", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#0f8f58", "line-width": 5 } });
      setFailed(false); setReady(true);
    });
    created.on("dragstart", () => setFollow(false));
    const resize = new ResizeObserver(() => created.resize());
    resize.observe(box.current);
    return () => { window.clearTimeout(late); resize.disconnect(); marker.current = null; map.current = null; created.remove(); };
  }, []);

  useEffect(() => {
    if (ready) (map.current?.getSource("route") as maplibregl.GeoJSONSource | undefined)?.setData(line(points));
  }, [ready, points]);

  const lat = here?.latitude, lon = here?.longitude;
  useEffect(() => {
    const m = map.current;
    if (!m || whole || lat === undefined || lon === undefined) return;
    if (!marker.current) {
      const dot = document.createElement("span"); dot.className = css.here;
      marker.current = new maplibregl.Marker({ element: dot }).setLngLat([lon, lat]).addTo(m);
    } else marker.current.setLngLat([lon, lat]);
    if (!follow) return;
    if (!placed.current) { m.jumpTo({ center: [lon, lat], zoom: 16 }); placed.current = true; } else m.easeTo({ center: [lon, lat], duration: 700 });
  }, [lat, lon, follow, whole, ready]);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready || !whole || points.length < 2) return;
    const bounds = points.reduce((b, p) => b.extend([p.longitude, p.latitude]), new maplibregl.LngLatBounds());
    m.fitBounds(bounds, { padding: 40, maxZoom: 17, duration: 0 });
  }, [ready, whole, points]);

  return <div className={css.mapWrap}>
    <div ref={box} className={css.map} role="img" aria-label="Mapa del recorrido" />
    {failed && !ready && <div className={css.noMap}>{points.length > 1 && <RouteShape points={points} />}<p>No pude cargar el mapa. {whole ? "Tu recorrido está guardado igual." : "El recorrido se sigue midiendo igual."}</p></div>}
    {!whole && !follow && <button type="button" className={css.center} onClick={() => setFollow(true)}>Centrar</button>}
  </div>;
}
