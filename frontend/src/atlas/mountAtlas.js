// MapLibre stays in this module so the main bundle never loads it. The view calls mountAtlas
// only after a WebGL check. Tiles come from OpenFreeMap (no key). Flood tracts are a file on
// this site; nothing here calls FloodLens.

import {
  CITY_CAMERA,
  GLOBE_CAMERA,
  FOUND_GREEN,
  MAP_CREDIT,
  MOTION,
  PARCEL_MIN_ZOOM,
  PLACES,
  STYLE_URL,
  buildingExtrusionLayer,
  firstSymbolLayerId,
  floodColorExpression,
  floodHeightExpression,
  floodOpacityExpression,
  mapPadding,
  marketColorExpression,
  marketHeightExpression,
  parcelColorExpression,
  placeCamera,
  pointBounds,
  stepMotion,
  vectorSourceId,
  waterColorExpression,
} from "../lib/atlas.js";

const SKY = {
  "sky-color": "#07090f",
  "horizon-color": "#7eb8ff",
  "fog-color": "#101a2e",
  "sky-horizon-blend": 0.55,
  "horizon-fog-blend": 0.65,
  "fog-ground-blend": 0.4,
  "atmosphere-blend": 0.85,
};

/**
 * @param {HTMLElement} container empty element MapLibre will own
 * @param {{ onSelect: Function, onMode: Function, onTract: Function, onZip: Function, onParcel: Function, onNeedParcels: Function, onProblem: Function, onFar: Function, onFlood: Function }} bridge latest callbacks
 * @param {{ tractsUrl: string, reducedMotion: boolean }} options
 */
export async function mountAtlas(container, bridge, { tractsUrl, reducedMotion }) {
  const [mod, worker] = await Promise.all([
    import("maplibre-gl"),
    import("maplibre-gl/dist/maplibre-gl-worker.mjs?url"),
    import("maplibre-gl/dist/maplibre-gl.css"),
  ]);
  // MapLibre 6 exports its members by name only, and its worker is a separate file the build
  // must ship and the map must be told about.
  const maplibregl = mod.default?.Map ? mod.default : mod;
  maplibregl.setWorkerUrl?.(worker.default);
  if (!maplibregl?.Map) throw new Error("MapLibre didn't load");

  const abort = new AbortController();
  let dead = false;
  let map;
  let raf = 0;
  let introTimer = 0;
  let applying = false;
  let flying = false;
  let userTookOver = false;
  let selectedGeoid = null;
  let floodVisible = true;
  let layer = "flood"; // which data layer shows: "flood" or "market"
  let selectedZip = null;
  let market = null; // { data, breaks } once the view hands it over
  let lastParcelCenter = null;
  let removed = false;
  let motion = { mode: "focus", hold: 0, yawRate: 0 };
  let lastFrame = 0;
  let ready = false;
  let queued = null;
  const markers = [];

  const publish = (mode) => {
    motion = { ...motion, mode };
    bridge.onMode?.(mode);
  };

  map = new maplibregl.Map({
    container,
    style: STYLE_URL,
    center: GLOBE_CAMERA.center,
    zoom: GLOBE_CAMERA.zoom,
    bearing: GLOBE_CAMERA.bearing,
    pitch: 0,
    bearingSnap: 0,
    maxPitch: 60,
    hash: false,
    // The sources' own credits come as three separate links; the map gets one short line instead
    // (MAP_CREDIT, added below), which still names every source its licence asks us to credit.
    attributionControl: false,
    logoPosition: "bottom-left",
    keyboard: false,
    renderWorldCopies: false,
    fadeDuration: 250,
    canvasContextAttributes: { antialias: true },
  });

  const tractsPromise = fetch(tractsUrl, { signal: abort.signal })
    .then((res) => {
      if (!res.ok) throw new Error(`Flood tracts answered ${res.status}`);
      return res.json();
    })
    .catch((err) => {
      if (dead || err?.name === "AbortError") return null;
      bridge.onProblem?.("Flood tracts didn't load. The city and the places are still here.");
      bridge.onFlood?.("error");
      return null;
    });

  function jump(camera) {
    applying = true;
    map.jumpTo(camera);
    applying = false;
  }

  let armingFlight = false;
  function go(camera, duration, { user = false } = {}) {
    if (removed || !map?.style) return;
    if (user) {
      window.clearTimeout(introTimer);
      userTookOver = true;
    }
    if (camera.zoom >= 6 && map.getProjection?.()?.type === "globe") {
      map.setProjection({ type: "mercator" });
    }
    if (reducedMotion) {
      flying = false;
      jump(camera);
      motion = { mode: "hold", hold: 0, yawRate: 0 };
      publish("hold");
      return;
    }
    // flyTo() stops whatever is running, and that stop fires moveend immediately.
    // Ignore that one event so the drift loop doesn't jumpTo and cancel the flight.
    armingFlight = true;
    flying = true;
    motion = { mode: "focus", hold: 0, yawRate: 0 };
    publish("focus");
    map.flyTo({ ...camera, duration, essential: true, curve: 1.45 });
    armingFlight = false;
  }

  function beginHold() {
    motion = { mode: "hold", hold: 0, yawRate: 0 };
    publish("hold");
  }

  // viewPad: the part of the map a card and the sheet leave open on a phone (setViewPadding).
  let viewPad = null;
  function applyPadding() {
    const pad = viewPad || mapPadding(container.clientWidth, container.clientHeight);
    applying = true;
    map.setPadding(pad);
    applying = false;
  }

  function paintNight() {
    const style = map.getStyle();
    const source = vectorSourceId(style);
    const before = firstSymbolLayerId(style?.layers);
    if (map.getLayer("background")) map.setPaintProperty("background", "background-color", "#07090f");
    if (map.getLayer("water")) map.setPaintProperty("water", "fill-color", waterColorExpression());
    if (map.getLayer("building")) {
      map.setPaintProperty("building", "fill-opacity", ["interpolate", ["linear"], ["zoom"], 12, 1, 13, 0]);
    }
    map.setLight({ anchor: "viewport", color: "#f3d7a6", intensity: 0.62, position: [1.15, 200, 28] });
    map.setSky(SKY);
    if (!source) return;
    const river = {
      id: "atlas-river",
      type: "line",
      source,
      "source-layer": "waterway",
      filter: ["==", ["get", "name"], "Mississippi River"],
      paint: {
        "line-color": "#7eb8ff",
        "line-width": ["interpolate", ["linear"], ["zoom"], 8, 1.4, 12, 5, 14, 9],
        "line-blur": 3,
        "line-opacity": 0.9,
      },
    };
    const riverGlow = {
      ...river,
      id: "atlas-river-glow",
      paint: { ...river.paint, "line-width": ["interpolate", ["linear"], ["zoom"], 8, 6, 12, 16, 14, 26], "line-opacity": 0.35, "line-blur": 8 },
    };
    if (!map.getLayer("atlas-river-glow")) map.addLayer(riverGlow, before);
    if (!map.getLayer("atlas-river")) map.addLayer(river, before);
    if (!map.getLayer("atlas-buildings")) map.addLayer(buildingExtrusionLayer(source), before);
  }

  function addFlood(data) {
    if (dead || !data || map.getSource("atlas-flood")) return;
    map.addSource("atlas-flood", { type: "geojson", data, promoteId: "geoid" });
    const before = map.getLayer("atlas-buildings") ? "atlas-buildings" : firstSymbolLayerId(map.getStyle()?.layers);
    map.addLayer(
      {
        id: "atlas-flood",
        type: "fill-extrusion",
        source: "atlas-flood",
        minzoom: 8,
        paint: {
          "fill-extrusion-color": floodColorExpression(),
          "fill-extrusion-height": floodHeightExpression(),
          "fill-extrusion-opacity": floodOpacityExpression(),
          "fill-extrusion-vertical-gradient": true,
        },
      },
      before,
    );
    map.setLayoutProperty("atlas-flood", "visibility", floodVisible ? "visible" : "none");
    bridge.onFlood?.("ready");
    hoverPointer("atlas-flood");
    applyLayer();
  }

  function hoverPointer(id) {
    map.on("mouseenter", id, () => {
      map.getCanvas().style.cursor = "pointer";
    });
    map.on("mouseleave", id, () => {
      map.getCanvas().style.cursor = "";
    });
  }

  function addMarket() {
    if (dead || !market || !ready || map.getSource("atlas-market")) return;
    map.addSource("atlas-market", { type: "geojson", data: market.data });
    const before = map.getLayer("atlas-buildings") ? "atlas-buildings" : firstSymbolLayerId(map.getStyle()?.layers);
    map.addLayer(
      {
        id: "atlas-market",
        type: "fill-extrusion",
        source: "atlas-market",
        minzoom: 8,
        paint: {
          "fill-extrusion-color": marketColorExpression(market.breaks),
          "fill-extrusion-height": marketHeightExpression(),
          "fill-extrusion-opacity": floodOpacityExpression(),
          "fill-extrusion-vertical-gradient": true,
        },
      },
      before,
    );
    hoverPointer("atlas-market");
    applyLayer();
  }

  function addParcelLayer() {
    if (map.getSource("atlas-parcels")) return;
    map.addSource("atlas-parcels", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({
      id: "atlas-parcels",
      type: "circle",
      source: "atlas-parcels",
      minzoom: PARCEL_MIN_ZOOM,
      paint: {
        "circle-color": parcelColorExpression(),
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 15, 2.5, 17, 5, 19, 8],
        "circle-stroke-color": "#07090f",
        "circle-stroke-width": 0.8,
        "circle-opacity": 0.92,
      },
    });
    hoverPointer("atlas-parcels");
  }

  // An owner's properties (Atlas search by owner name): green dots in white rings with a green halo,
  // at every zoom, above the parcels. Green is used nowhere else on the map (the flood relief is blue
  // to gold, the market teal to pale green, the place lights gold), so "the green ones" is enough.
  function addOwnerLayer() {
    if (map.getSource("atlas-owner")) return;
    map.addSource("atlas-owner", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    map.addLayer({
      id: "atlas-owner-halo",
      type: "circle",
      source: "atlas-owner",
      paint: {
        "circle-color": FOUND_GREEN,
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 9, 13, 14, 17, 22],
        "circle-opacity": 0.35,
        "circle-blur": 0.55,
      },
    });
    map.addLayer({
      id: "atlas-owner",
      type: "circle",
      source: "atlas-owner",
      paint: {
        "circle-color": FOUND_GREEN,
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, 5, 13, 7.5, 17, 11],
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 9, 1.8, 17, 2.8],
      },
    });
    hoverPointer("atlas-owner");
  }

  // One found property (a searched address, a parcel or one of an owner's properties): a green pin
  // standing over it, so it reads above the buildings at any pitch.
  let pin = null;
  let lastOwner = null;
  function setPin(lng, lat) {
    if (removed || !map) return;
    if (!pin) {
      const el = document.createElement("div");
      el.className = "atlas-pin";
      el.setAttribute("aria-hidden", "true");
      el.innerHTML =
        '<svg viewBox="0 0 30 42" width="30" height="42"><path d="M15 1.5C7.5 1.5 1.5 7.4 1.5 14.8c0 9.8 13.5 25.7 13.5 25.7S28.5 24.6 28.5 14.8C28.5 7.4 22.5 1.5 15 1.5z" fill="' +
        FOUND_GREEN +
        '" stroke="#fff" stroke-width="2.5"/><circle cx="15" cy="14.5" r="5" fill="#fff"/></svg>';
      pin = new maplibregl.Marker({ element: el, anchor: "bottom" });
    }
    pin.setLngLat([lng, lat]).addTo(map);
  }
  function clearPin() {
    pin?.remove();
  }

  // Data layers are exclusive: the flood relief or the market, never both stacked.
  function applyLayer() {
    if (removed || !map?.style) return;
    if (map.getLayer("atlas-flood")) map.setLayoutProperty("atlas-flood", "visibility", layer === "flood" && floodVisible ? "visible" : "none");
    if (map.getLayer("atlas-market")) map.setLayoutProperty("atlas-market", "visibility", layer === "market" ? "visible" : "none");
  }

  function select(source, id, current) {
    if (current != null && current !== id && map.getSource(source)) map.setFeatureState({ source, id: current }, { selected: false });
    if (id != null && map.getSource(source)) map.setFeatureState({ source, id }, { selected: true });
    return id;
  }

  // One click handler, top layer first: a parcel, then the visible data layer.
  function onClick(event) {
    const visible = (id) => map.getLayer(id) && map.getLayoutProperty(id, "visibility") !== "none";
    const at = (id) => (visible(id) ? map.queryRenderedFeatures(event.point, { layers: [id] })[0] : null);
    const { lng, lat } = event.lngLat;
    const owned = at("atlas-owner");
    if (owned) {
      bridge.onOwnerPoint?.({ ...owned.properties, lng: owned.geometry.coordinates[0], lat: owned.geometry.coordinates[1] });
      return;
    }
    const parcel = map.getZoom() >= PARCEL_MIN_ZOOM ? at("atlas-parcels") : null;
    if (parcel) {
      bridge.onParcel?.({ ...parcel.properties, lng: parcel.geometry.coordinates[0], lat: parcel.geometry.coordinates[1] });
      return;
    }
    const zip = at("atlas-market");
    if (zip) {
      selectedZip = select("atlas-market", zip.id, selectedZip);
      bridge.onZip?.({ ...zip.properties });
      return;
    }
    const tract = at("atlas-flood");
    if (tract?.properties?.geoid) {
      selectedGeoid = select("atlas-flood", tract.properties.geoid, selectedGeoid);
      bridge.onTract?.({ geoid: tract.properties.geoid, quintile: Number(tract.properties.quintile), score: Number(tract.properties.score), lng, lat });
    }
  }

  // Parcels near the camera, once it is close enough to tell lots apart and has stopped moving.
  function maybeNeedParcels() {
    if (dead || map.getZoom() < PARCEL_MIN_ZOOM) return;
    const { lng, lat } = map.getCenter();
    if (lastParcelCenter && Math.hypot(lng - lastParcelCenter.lng, lat - lastParcelCenter.lat) < 0.002) return;
    lastParcelCenter = { lng, lat };
    bridge.onNeedParcels?.({ lng, lat });
  }

  function clearTract() {
    if (selectedGeoid && map.getSource("atlas-flood")) {
      map.setFeatureState({ source: "atlas-flood", id: selectedGeoid }, { selected: false });
    }
    selectedGeoid = null;
    bridge.onTract?.(null);
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (dead || flying) {
      lastFrame = now;
      return;
    }
    const dt = lastFrame ? (now - lastFrame) / 1000 : 0;
    lastFrame = now;
    const next = stepMotion(motion, dt, { reducedMotion });
    if (next.mode !== motion.mode) bridge.onMode?.(next.mode);
    motion = { mode: next.mode, hold: next.hold, yawRate: next.yawRate };
    if (next.bearingDeltaDeg && !map.isMoving()) {
      applying = true;
      map.jumpTo({ bearing: map.getBearing() + next.bearingDeltaDeg });
      applying = false;
    }
  }

  function onGestureStart(event) {
    if (applying || !event.originalEvent) return;
    userTookOver = true;
    window.clearTimeout(introTimer);
    const type = event.originalEvent.type || "";
    const dragging = /^(mouse|pointer|touch)/.test(type);
    motion = { mode: dragging ? "drag" : "hold", hold: 0, yawRate: 0 };
    publish(motion.mode);
  }

  function onPointerUp() {
    if (motion.mode !== "drag") return;
    motion = { mode: "hold", hold: 0, yawRate: 0 };
    publish("hold");
  }

  function onMoveEnd() {
    maybeNeedParcels();
    if (applying || armingFlight) return;
    const wasFlying = flying;
    if (wasFlying && map.isMoving()) return;
    flying = false;
    if (motion.mode === "drag") return;
    if (wasFlying || motion.mode === "hold" || motion.mode === "focus") beginHold();
  }

  function onZoom() {
    if (applying) return;
    const zoom = map.getZoom();
    bridge.onFar?.(zoom < 5.2);
    const blend = zoom < 3 ? 0.9 : zoom < 6 ? 0.55 : zoom < 9 ? 0.18 : 0;
    if (blend !== onZoom.blend) {
      onZoom.blend = blend;
      map.setSky({ ...SKY, "atmosphere-blend": blend });
    }
  }

  // A missing sprite (the dark style asks for a few icons) must not spam errors or stall the style.
  map.on("styleimagemissing", (event) => {
    if (removed || map.hasImage?.(event.id)) return;
    map.addImage(event.id, { width: 1, height: 1, data: new Uint8Array(4) });
  });

  // MapLibre sizes the canvas once, and ignores the first ResizeObserver note. If the
  // container is still 0px on that first read, the canvas sticks at the 300px fallback
  // and the city never appears. Measure again once layout has settled.
  const fit = () => {
    try {
      if (!removed && map?.style) map.resize();
    } catch {
      /* the map is already gone */
    }
  };
  const fitObserver = new ResizeObserver(fit);
  fitObserver.observe(container);
  requestAnimationFrame(fit);
  const fitTimers = [window.setTimeout(fit, 50), window.setTimeout(fit, 400)];

  map.on("error", (event) => {
    const msg = String(event?.error?.message || "");
    if (!msg || /sprite|glyph|image|already exists/i.test(msg)) return;
    if (/style|fetch|ajax|network|failed to load/i.test(msg)) {
      bridge.onProblem?.("The basemap didn't load. The place list still works, and you can reload to try the map again.");
    }
  });

  map.addControl(
    {
      onAdd() {
        const el = document.createElement("div");
        el.className = "maplibregl-ctrl maplibregl-ctrl-attrib atlas-credit";
        el.innerHTML = MAP_CREDIT;
        return el;
      },
      onRemove() {},
    },
    "bottom-right",
  );

  map.on("load", () => {
    if (dead) return;
    try {
      map.setProjection({ type: "globe" });
      paintNight();
    } catch (err) {
      bridge.onProblem?.(err?.message || "The night style couldn't be applied.");
    }
    for (const place of PLACES) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "atlas-marker";
      button.dataset.active = "false";
      button.setAttribute("aria-label", place.name);
      const core = document.createElement("span");
      core.className = "atlas-marker-core";
      core.setAttribute("aria-hidden", "true");
      button.append(core);
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        event.preventDefault();
        bridge.onSelect?.(place.id);
      });
      const marker = new maplibregl.Marker({ element: button, anchor: "center" }).setLngLat([place.lng, place.lat]).addTo(map);
      marker.placeId = place.id;
      markers.push(marker);
    }
    applyPadding();
    addParcelLayer();
    addOwnerLayer();
    map.on("click", onClick);
    map.on("movestart", onGestureStart);
    map.on("moveend", onMoveEnd);
    map.on("zoom", onZoom);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    window.addEventListener("resize", applyPadding);
    tractsPromise.then((data) => {
      if (!dead) addFlood(data);
    });
    lastFrame = performance.now();
    raf = requestAnimationFrame(frame);
    ready = true;
    addMarket();
    if (queued) {
      const job = queued;
      queued = null;
      job();
    } else if (reducedMotion) {
      jump(CITY_CAMERA);
      beginHold();
      bridge.onFar?.(false);
    } else {
      jump(GLOBE_CAMERA);
      motion = { mode: "drift", hold: 0, yawRate: 0 };
      publish("drift");
      bridge.onFar?.(true);
      introTimer = window.setTimeout(() => {
        if (dead || userTookOver) return;
        go(CITY_CAMERA, 5600);
      }, MOTION.introSeconds * 1000);
    }
  });

  return {
    destroy() {
      dead = true;
      abort.abort();
      cancelAnimationFrame(raf);
      window.clearTimeout(introTimer);
      for (const timer of fitTimers) window.clearTimeout(timer);
      fitObserver.disconnect();
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("resize", applyPadding);
      if (!removed) {
        removed = true;
        map.remove();
      }
    },
    showPlace(place) {
      if (!place) return;
      const run = () => go(placeCamera(place), 1700, { user: true });
      if (!ready) queued = run;
      else run();
    },
    showCity() {
      const run = () => {
        clearTract();
        go(CITY_CAMERA, 2000, { user: true });
      };
      if (!ready) queued = run;
      else run();
    },
    setActive(id) {
      for (const marker of markers) {
        const on = marker.placeId === id;
        marker.getElement().dataset.active = on ? "true" : "false";
        marker.getElement().setAttribute("aria-pressed", on ? "true" : "false");
      }
    },
    setFlood(on) {
      floodVisible = !!on;
      // A removed map (strict-mode remount, or WebGL giving up) has no style. Don't throw into React.
      applyLayer();
    },
    setLayer(next) {
      layer = next === "market" ? "market" : "flood";
      applyLayer();
    },
    setMarket(data, breaks) {
      market = { data, breaks };
      addMarket();
    },
    setParcels(collection) {
      if (removed || !map?.style) return;
      map.getSource("atlas-parcels")?.setData(collection);
    },
    showPoint(lng, lat) {
      const run = () => go({ center: [lng, lat], zoom: 16.6, pitch: 58, bearing: map.getBearing() }, 1800, { user: true });
      if (!ready) queued = run;
      else run();
    },
    // An owner's properties on the map, the camera fitted around them (one property: close in).
    showOwner(collection) {
      lastOwner = collection;
      const run = () => {
        if (removed || !map?.style) return;
        map.getSource("atlas-owner")?.setData(collection);
        const bounds = pointBounds(collection);
        if (!bounds) return;
        const [[w, s], [e, n]] = bounds;
        if (w === e && s === n) {
          go({ center: [w, s], zoom: 16.6, pitch: 58, bearing: map.getBearing() }, 1800, { user: true });
          return;
        }
        const camera = map.cameraForBounds(bounds, { padding: 56, maxZoom: 16.2 });
        if (camera) go({ center: camera.center, zoom: camera.zoom, pitch: 50, bearing: map.getBearing() }, 1900, { user: true });
      };
      if (!ready) queued = run;
      else run();
    },
    setPin,
    clearPin,
    // Aim at the gap a phone's card and sheet leave open (null: the usual padding), then re-centre
    // on what the card is about.
    // Unchanged padding is left alone: setPadding() is a jump, and it would stop the flight a search
    // just started (on a desktop the effect passes null after every search).
    setViewPadding(pad) {
      const same = (a, b) =>
        a === b || (a && b && ["top", "bottom", "left", "right"].every((k) => a[k] === b[k]));
      if (same(pad, viewPad)) return;
      viewPad = pad;
      if (!removed && map?.style) applyPadding();
    },
    refitOwner() {
      if (lastOwner) this.showOwner(lastOwner);
    },
    clearOwner() {
      if (removed || !map?.style) return;
      map.getSource("atlas-owner")?.setData({ type: "FeatureCollection", features: [] });
    },
    clearZip() {
      selectedZip = select("atlas-market", null, selectedZip);
    },
    clearTract,
  };
}
