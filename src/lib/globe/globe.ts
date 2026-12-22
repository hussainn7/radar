import {
  DataTexture,
  LinearFilter,
  RedFormat,
  RepeatWrapping,
  Camera,
  Scene,
  UnsignedByteType,
  WebGLRenderer,
} from "three";
import {
  GlobeUnavailable,
  type CreateGlobe,
  type FrameStats,
  type GlobeOptions,
  type GlobePick,
  type GlobeScene,
  type GlobeView,
} from "../contract";
import { CameraRig, HOME } from "./camera";
import { coastSegments, decodeRings, rasterizeLand } from "./coastline";
import { approach, clamp } from "./easing";
import { tangentTowards, toLatLon, vec3 } from "./geo";
import { attachInput } from "./input";
import { LabelLayer } from "./labels";
import { ArcLayer } from "./layers/arcs";
import { createBody } from "./layers/body";
import { createCoast } from "./layers/coast";
import { MarkerLayer } from "./layers/markers";
import { FrameUniforms } from "./layers/shared";
import { arcDistance } from "./pick";
import { RouteSet, type RouteSlot } from "./routes";
import { FrameRecorder } from "./stats";
import { View, type Inset, type ScreenPoint } from "./view";

const CAPACITY = 512;
const MAX_PIXEL_RATIO = 2;
const LAND_WIDTH = 2048;
const ARC_TOLERANCE = 8;
const MARKER_TOLERANCE = 6;
/** While the globe moves under a resting pointer, look this often. */
const REPICK_MS = 120;
/** Longest step after a stall, so that nothing leaps. */
const MAX_STEP_MS = 100;

const SIDES = ["left", "right", "top", "bottom"] as const;

const EMPTY_VIEW: GlobeView = {
  routes: [],
  origin: { kind: "neutral" },
  selectedRouteId: null,
  isolatedAppId: null,
  labels: new Map(),
};

/** The globe that holds a canvas, so that a late release can tell it is gone. */
const owners = new WeakMap<HTMLCanvasElement, Globe>();

export const createGlobe: CreateGlobe = (canvas, options) =>
  new Globe(canvas, options);

class Globe implements GlobeScene {
  private readonly options: GlobeOptions;
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  /** The shaders use their own matrix; the renderer only wants some camera. */
  private readonly camera = new Camera();
  private readonly uniforms = new FrameUniforms();
  private readonly land: DataTexture;
  private readonly arcs: ArcLayer;
  private readonly markers: MarkerLayer;
  private readonly labels: LabelLayer;
  private readonly set: RouteSet;
  private readonly rig = new CameraRig();
  private readonly view = new View();
  private readonly recorder = new FrameRecorder();
  private readonly listening = new AbortController();
  private readonly observer: ResizeObserver;
  private readonly detachInput: () => void;

  private data = EMPTY_VIEW;
  private hoverHandler: Parameters<GlobeScene["onHover"]>[0] | null = null;
  private selectHandler: Parameters<GlobeScene["onSelect"]>[0] | null = null;

  private width = 0;
  private height = 0;
  private request = 0;
  private previous: number | null = null;
  private lost = false;
  private disposed = false;
  private started = false;

  private flowMs = 0;
  private flowRate = 0;
  private reveal = 0;
  private grown = 0;
  private headroom = 1;
  private readonly inset: Inset;

  private pointer: { x: number; y: number } | null = null;
  private pointerMoved = false;
  /** The view changed since the last look under the pointer. */
  private pickStale = false;
  private sincePick = 0;
  private hovered: GlobePick = null;

  private readonly point = vec3();
  private readonly screen: ScreenPoint = { x: 0, y: 0, depth: 0 };
  private readonly labelled = new Set<string>();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    options: GlobeOptions,
  ) {
    this.options = { ...options, inset: { ...options.inset } };
    this.inset = { ...options.inset };
    // Every edge is smoothed in its shader, so there is nothing for
    // multisampling to add, and no depth to store.
    const context = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
    });
    if (!context || context.isContextLost()) {
      throw new GlobeUnavailable("WebGL 2 is not available");
    }
    owners.set(canvas, this);
    this.renderer = new WebGLRenderer({ canvas, context });
    this.renderer.sortObjects = true;

    const rings = decodeRings();
    this.land = new DataTexture(
      rasterizeLand(rings, LAND_WIDTH) ?? new Uint8Array(1),
      LAND_WIDTH,
      LAND_WIDTH / 2,
      RedFormat,
      UnsignedByteType,
    );
    this.land.wrapS = RepeatWrapping;
    this.land.minFilter = this.land.magFilter = LinearFilter;
    this.land.unpackAlignment = 1;
    this.land.needsUpdate = true;

    this.arcs = new ArcLayer(this.uniforms, CAPACITY);
    this.markers = new MarkerLayer(this.uniforms, CAPACITY);
    this.set = new RouteSet(this.arcs, this.markers);
    this.scene.matrixWorldAutoUpdate = false;
    this.scene.add(
      createBody(this.uniforms, this.land),
      createCoast(this.uniforms, coastSegments(rings)),
      this.arcs.mesh,
      this.markers.mesh,
    );

    this.labels = new LabelLayer(canvas);
    this.applyMotion();

    this.detachInput = attachInput(canvas, {
      grab: () => {
        this.rig.grab();
        this.setHovered(null, 0, 0);
        this.canvas.style.cursor = "grabbing";
        this.schedule();
      },
      drag: (dx, dy, ms) => {
        const scale = this.view.degreesPerPixel;
        const shrink = Math.max(
          0.35,
          Math.cos((this.rig.pose.lat * Math.PI) / 180),
        );
        this.rig.drag(dy * scale, (-dx * scale) / shrink, ms);
        this.schedule();
      },
      release: (still) => {
        this.rig.release(still);
        this.canvas.style.cursor = "";
        this.schedule();
      },
      zoom: (factor) => this.nudge({ zoom: factor }),
      point: (position) => {
        this.pointer = position;
        this.pointerMoved = true;
        this.schedule();
      },
      click: (x, y) => this.selectHandler?.(this.pick(x, y)),
    });

    const { signal } = this.listening;
    canvas.addEventListener(
      "webglcontextlost",
      () => {
        this.lost = true;
        this.stop();
      },
      { signal },
    );
    canvas.addEventListener(
      "webglcontextrestored",
      () => {
        this.lost = false;
        this.set.invalidate();
        this.schedule();
      },
      { signal },
    );
    document.addEventListener(
      "visibilitychange",
      () => (document.hidden ? this.stop() : this.schedule()),
      { signal },
    );
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.watchPixelRatio();
    this.resize();
  }

  setView(view: GlobeView): void {
    if (this.disposed) return;
    this.data = view;
    const originMoved = this.set.apply(view);
    if (originMoved) {
      this.grown = 0;
      if (!this.started) this.goHome();
    }
    this.started = true;
    this.pickStale = true;
    this.schedule();
  }

  setOptions(options: Partial<GlobeOptions>): void {
    if (this.disposed) return;
    const { inset, ...rest } = options;
    Object.assign(this.options, rest);
    if (inset) Object.assign(this.options.inset, inset);
    // Panels that open later push the globe aside; the first ones do not.
    if (!this.started) Object.assign(this.inset, this.options.inset);
    this.applyMotion();
    this.schedule();
  }

  resetCamera(): void {
    if (this.disposed) return;
    const { origin } = this.data;
    this.fly(
      origin.kind === "chosen"
        ? { lat: clamp(origin.lat * 0.75, -45, 45), lon: origin.lon, zoom: 1 }
        : HOME,
    );
  }

  focusRoute(id: string): void {
    const slot = this.set.route(id);
    if (this.disposed || !slot) return;
    this.fly(this.facing(slot));
  }

  nudge(change: { lat?: number; lon?: number; zoom?: number }): void {
    if (this.disposed) return;
    this.rig.nudge(change);
    this.schedule();
  }

  onHover(handler: (pick: GlobePick, x: number, y: number) => void): void {
    this.hoverHandler = handler;
  }

  onSelect(handler: (pick: GlobePick) => void): void {
    this.selectHandler = handler;
  }

  takeStats(): FrameStats {
    const { calls, triangles } = this.renderer.info.render;
    return { ...this.recorder.take(), drawCalls: calls, triangles };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stop();
    this.listening.abort();
    this.detachInput();
    this.observer.disconnect();
    this.labels.dispose();
    this.canvas.style.cursor = "";
    for (const mesh of [...this.scene.children]) {
      const { geometry, material } = mesh as ArcLayer["mesh"];
      geometry.dispose();
      material.dispose();
    }
    this.land.dispose();
    this.renderer.dispose();
    this.releaseContext();
  }

  /**
   * Browsers allow few contexts at a time and free them late, so a canvas that
   * is really gone gives its context back at once. One that stays in the page
   * keeps it, because a lost context could not be used by the next globe.
   */
  private releaseContext(): void {
    const { canvas } = this;
    const context = this.renderer.getContext();
    setTimeout(() => {
      if (owners.get(canvas) !== this) return;
      owners.delete(canvas);
      if (canvas.isConnected) return;
      context.getExtension("WEBGL_lose_context")?.loseContext();
    });
  }

  // ------------------------------------------------------------------ frames

  private schedule(): void {
    if (this.request || this.disposed || this.lost || document.hidden) return;
    this.request = requestAnimationFrame(this.tick);
  }

  private stop(): void {
    cancelAnimationFrame(this.request);
    this.request = 0;
    this.previous = null;
    this.recorder.pause();
  }

  private readonly tick = (now: number): void => {
    this.request = 0;
    this.recorder.record(now);
    const ms =
      this.previous === null
        ? 1000 / 60
        : Math.min(now - this.previous, MAX_STEP_MS);
    this.previous = now;
    const moving = this.advance(ms);
    this.draw();
    if (moving) this.schedule();
    else this.stop();
  };

  /** Moves everything that depends on time. Returns whether to go on. */
  private advance(ms: number): boolean {
    const { rig, set, options } = this;
    const immediate = options.reducedMotion;
    const pointing =
      this.hovered?.kind === "route" || this.hovered?.kind === "place";
    rig.spinning =
      options.autoRotate &&
      !options.frozen &&
      !immediate &&
      !pointing &&
      this.data.selectedRouteId === null;
    let moving = rig.advance(ms);
    if (set.ease(ms, immediate)) moving = true;

    const flows = !options.frozen && !immediate;
    this.flowRate = approach(this.flowRate, flows ? 1 : 0, 9, ms, 0.02);
    this.flowMs += ms * this.flowRate;
    if (this.flowRate > 0 && set.flowing) moving = true;

    const fade = immediate ? 16 : 2.6;
    this.reveal = approach(this.reveal, 1, fade, ms, 0.004);
    if (this.started)
      this.grown = approach(this.grown, 1, immediate ? 16 : 3.4, ms, 0.004);
    if (this.reveal < 1 || (this.started && this.grown < 1)) moving = true;

    const headroom = set.frame.neutral ? 1 : 0.2;
    this.headroom = immediate
      ? headroom
      : approach(this.headroom, headroom, 5, ms);
    if (this.headroom !== headroom) moving = true;
    for (const side of SIDES) {
      const wanted = options.inset[side];
      this.inset[side] = immediate
        ? wanted
        : approach(this.inset[side], wanted, 9, ms, 0.05);
      if (this.inset[side] !== wanted) moving = true;
    }

    this.updateView();
    this.sincePick += ms;
    const waited = this.sincePick > REPICK_MS;
    if (
      this.pointerMoved ||
      (this.pointer && waited && (moving || this.pickStale))
    ) {
      this.updateHover();
    }
    // A resting pointer must also notice a route that went away.
    if (this.pointer && this.pickStale) moving = true;
    return moving;
  }

  private draw(): void {
    if (this.width === 0 || this.height === 0 || this.lost) return;
    this.set.upload();
    this.uniforms.write(this.view);
    this.uniforms.uReveal.value = this.reveal;
    this.arcs.setFlow(this.flowMs, this.options.reducedMotion);
    this.arcs.setGrown(this.grown);
    this.renderer.render(this.scene, this.camera);
    this.drawLabels();
  }

  private updateView(): void {
    this.view.update(
      this.rig.pose,
      this.width,
      this.height,
      this.inset,
      this.headroom,
    );
  }

  private resize(): void {
    if (this.disposed) return;
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
    if (
      width === this.width &&
      height === this.height &&
      ratio === this.renderer.getPixelRatio()
    ) {
      return;
    }
    this.width = width;
    this.height = height;
    if (width === 0 || height === 0) return;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(width, height, false);
    this.uniforms.uPixelRatio.value = ratio;
    this.labels.place(this.canvas);
    // Resizing clears the canvas, so draw before the browser shows it empty.
    this.updateView();
    this.draw();
    this.schedule();
  }

  /** Moving to another display changes the ratio but not the size. */
  private watchPixelRatio(): void {
    if (this.disposed) return;
    matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener(
      "change",
      () => {
        this.resize();
        this.watchPixelRatio();
      },
      { once: true, signal: this.listening.signal },
    );
  }

  private applyMotion(): void {
    this.rig.immediate = this.options.reducedMotion;
    this.labels.setFade(this.options.reducedMotion ? 0 : 160);
  }

  // ------------------------------------------------------------------ camera

  private fly(to: { lat: number; lon: number; zoom?: number }): void {
    this.rig.flyTo(to);
    if (this.options.reducedMotion) this.reveal = 0;
    this.schedule();
  }

  private goHome(): void {
    const { immediate } = this.rig;
    this.rig.immediate = true;
    this.resetCamera();
    this.rig.immediate = immediate;
    this.headroom = this.set.frame.neutral ? 1 : 0.2;
  }

  /**
   * Puts the place near the middle, a little off so that its arc shows. From
   * higher up the neutral hub would lie in front of the pole.
   */
  private facing(slot: RouteSlot): { lat: number; lon: number } {
    const { frame } = this.set;
    if (frame.neutral) {
      return { lat: clamp(slot.lat * 0.6 + 8, -25, 33), lon: slot.lon };
    }
    const towards = tangentTowards(slot.place, frame.axis, vec3());
    const back = Math.min(slot.curve.angle * 0.3, 0.42);
    const c = Math.cos(back);
    const s = Math.sin(back);
    return toLatLon({
      x: slot.place.x * c + towards.x * s,
      y: slot.place.y * c + towards.y * s,
      z: slot.place.z * c + towards.z * s,
    });
  }

  // ----------------------------------------------------------------- picking

  private pick(x: number, y: number): GlobePick {
    const { set, view, screen, point } = this;
    let nearest = Infinity;
    let placeId: string | null = null;
    for (let i = 0; i < set.placeTable.high; i++) {
      const place = set.places[i]!;
      if (set.placeTable.keyAt(i) === null || !set.reachable(place)) continue;
      if (view.facing(place.place) < 0.05) continue;
      view.project(place.place, screen);
      const distance = Math.hypot(screen.x - x, screen.y - y);
      if (distance <= place.radius + MARKER_TOLERANCE && distance < nearest) {
        nearest = distance;
        placeId = place.id;
      }
    }
    if (placeId !== null) {
      const routeIds: string[] = [];
      for (const route of this.data.routes) {
        const slot = route.placeId === placeId ? set.route(route.id) : null;
        if (slot && set.reachable(slot)) routeIds.push(route.id);
      }
      return { kind: "place", placeId, routeIds };
    }

    let routeId: string | null = null;
    nearest = ARC_TOLERANCE;
    for (let i = 0; i < set.routeTable.high; i++) {
      const slot = set.routes[i]!;
      if (set.routeTable.keyAt(i) === null || !set.reachable(slot)) continue;
      const distance = arcDistance(view, set.frame, slot.curve, x, y, nearest);
      if (distance <= nearest) {
        nearest = distance;
        routeId = slot.id;
      }
    }
    if (routeId !== null) return { kind: "route", id: routeId };
    return view.surfaceAt(x, y, point)
      ? { kind: "surface", ...toLatLon(point) }
      : null;
  }

  private updateHover(): void {
    const moved = this.pointerMoved;
    this.pointerMoved = this.pickStale = false;
    this.sincePick = 0;
    const { pointer } = this;
    const pick = pointer ? this.pick(pointer.x, pointer.y) : null;
    if (!moved && samePick(pick, this.hovered)) return;
    this.setHovered(pick, pointer?.x ?? 0, pointer?.y ?? 0);
  }

  private setHovered(pick: GlobePick, x: number, y: number): void {
    if (pick === null && this.hovered === null) return;
    if (!samePick(pick, this.hovered)) {
      this.set.setHover(pick);
      this.canvas.style.cursor =
        pick?.kind === "route" || pick?.kind === "place" ? "pointer" : "";
    }
    this.hovered = pick;
    this.hoverHandler?.(pick, x, y);
    this.schedule();
  }

  // ------------------------------------------------------------------ labels

  private drawLabels(): void {
    const { labels, set, data, hovered } = this;
    labels.begin(this.view, this.inset);
    this.labelled.clear();
    if (data.labels.size > 0) {
      if (data.selectedRouteId !== null) this.labelRoute(data.selectedRouteId);
      if (hovered?.kind === "route") this.labelRoute(hovered.id);
      if (hovered?.kind === "place" && hovered.routeIds[0] !== undefined) {
        this.labelRoute(hovered.routeIds[0]);
      }
      if (set.isolatedAppId !== null) {
        for (const route of data.routes) {
          if (labels.full) break;
          if (route.appId === set.isolatedAppId) this.labelRoute(route.id);
        }
      }
    }
    labels.end();
  }

  private labelRoute(id: string): void {
    const { data, view, screen, labelled } = this;
    const slot = this.set.route(id);
    if (!slot || labelled.has(slot.placeId) || slot.presence < 0.3) return;
    const text = data.labels.get(slot.placeId) ?? data.labels.get(id);
    if (!text) return;
    labelled.add(slot.placeId);
    view.project(slot.place, screen);
    this.labels.add(
      slot.placeId,
      text,
      screen.x,
      screen.y,
      view.facing(slot.place) > 0.14,
      screen.x >= view.centreX ? "right" : "left",
    );
  }
}

function samePick(a: GlobePick, b: GlobePick): boolean {
  if (a === null || b === null) return a === b;
  if (a.kind === "route") return b.kind === "route" && a.id === b.id;
  if (a.kind === "place") return b.kind === "place" && a.placeId === b.placeId;
  return b.kind === "surface";
}
