import { Annotation, PathAnnotation } from "../types/document";

export type BoxAnnotation = Exclude<Annotation, PathAnnotation>;

export function isBoxAnnotation(ann: Annotation): ann is BoxAnnotation {
  return ann.kind !== "pen" && ann.kind !== "highlighter";
}

export function cloneAnnotationWithOffset(
  orig: Annotation,
  newId: string,
  dx: number,
  dy: number,
  targetPageId?: string
): Annotation {
  const pageId = targetPageId ?? orig.pageId;
  if (!isBoxAnnotation(orig)) {
    return {
      ...orig,
      id: newId,
      pageId,
      points: orig.points.map((p) => ({
        x: Math.max(0, Math.min(0.98, p.x + dx)),
        y: Math.max(0, Math.min(0.98, p.y + dy)),
      })),
    };
  }
  return {
    ...orig,
    id: newId,
    pageId,
    x: Math.max(-0.05, Math.min(0.92, orig.x + dx)),
    y: Math.max(-0.05, Math.min(0.92, orig.y + dy)),
  };
}

export function nudgeAnnotation(ann: Annotation, dx: number, dy: number): Annotation {
  if (!isBoxAnnotation(ann)) {
    return {
      ...ann,
      points: ann.points.map((p) => ({
        x: Math.max(0, Math.min(1, p.x + dx)),
        y: Math.max(0, Math.min(1, p.y + dy)),
      })),
    };
  }
  return {
    ...ann,
    x: Math.max(-0.05, Math.min(0.98, ann.x + dx)),
    y: Math.max(-0.05, Math.min(0.98, ann.y + dy)),
  };
}

export interface LayoutBox {
  x: number; // 0..1
  y: number; // 0..1
  width: number; // 0..1
  height: number; // 0..1
}

export interface SnapGuideLine {
  orientation: "v" | "h";
  pos: number; // 0..1
  kind: "page" | "text" | "item";
}

export interface SnapResult {
  x: number;
  y: number;
  guides: SnapGuideLine[];
}

const SNAP_STORAGE_KEY = "snappypdf_snap_enabled";

export function loadSnapEnabled(): boolean {
  try {
    const raw = localStorage.getItem(SNAP_STORAGE_KEY);
    if (raw === null) return true;
    return raw === "true";
  } catch {
    return true;
  }
}

export function saveSnapEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SNAP_STORAGE_KEY, enabled ? "true" : "false");
  } catch {
    // ignore storage errors
  }
}

type HAnchor = "top" | "center" | "bottom";
type VAnchor = "left" | "center" | "right";

interface VTarget {
  pos: number;
  anchor: VAnchor | "any";
  kind: "page" | "text" | "item";
}

interface HTarget {
  pos: number;
  anchor: HAnchor | "any";
  kind: "page" | "text" | "item";
}

export function computeLayoutSnap(
  candidate: LayoutBox,
  opts: {
    pageWidthPx: number;
    pageHeightPx: number;
    annotations: Annotation[];
    excludeId?: string | null;
    layoutLines?: LayoutBox[];
    thresholdPx?: number;
  }
): SnapResult {
  const {
    pageWidthPx,
    pageHeightPx,
    annotations,
    excludeId,
    layoutLines = [],
    thresholdPx = 7,
  } = opts;

  const threshX = thresholdPx / Math.max(100, pageWidthPx);
  const threshY = thresholdPx / Math.max(100, pageHeightPx);

  const vTargets: VTarget[] = [
    { pos: 0.06, anchor: "left", kind: "page" },
    { pos: 0.5, anchor: "center", kind: "page" },
    { pos: 0.94, anchor: "right", kind: "page" },
  ];
  const hTargets: HTarget[] = [
    { pos: 0.06, anchor: "top", kind: "page" },
    { pos: 0.5, anchor: "center", kind: "page" },
    { pos: 0.94, anchor: "bottom", kind: "page" },
  ];

  // Sibling annotations: match left-to-left, center-to-center, right-to-right, top-to-top, middle-to-middle, bottom-to-bottom
  for (const ann of annotations) {
    if (ann.id === excludeId) continue;
    if (!isBoxAnnotation(ann)) continue;
    const ax = Math.min(ann.x, ann.x + ann.width);
    const ay = Math.min(ann.y, ann.y + ann.height);
    const aw = Math.abs(ann.width);
    const ah = Math.abs(ann.height);
    if (aw <= 0.001 || ah <= 0.001) continue;

    vTargets.push({ pos: ax, anchor: "left", kind: "item" });
    vTargets.push({ pos: ax + aw / 2, anchor: "center", kind: "item" });
    vTargets.push({ pos: ax + aw, anchor: "right", kind: "item" });

    hTargets.push({ pos: ay, anchor: "top", kind: "item" });
    hTargets.push({ pos: ay + ah / 2, anchor: "center", kind: "item" });
    hTargets.push({ pos: ay + ah, anchor: "bottom", kind: "item" });
  }

  // PDF / OCR text lines: match vertical center (ideal for checkmarks/stamps/text beside a line) & column edges
  const seenH = new Set<number>();
  const seenV = new Set<number>();
  for (const span of layoutLines) {
    const cy = span.y + span.height / 2;
    const cyKey = Math.round(cy * 450);
    if (!seenH.has(cyKey)) {
      seenH.add(cyKey);
      hTargets.push({ pos: cy, anchor: "center", kind: "text" });
    }
    const lxKey = Math.round(span.x * 350);
    if (!seenV.has(lxKey)) {
      seenV.add(lxKey);
      vTargets.push({ pos: span.x, anchor: "left", kind: "text" });
      vTargets.push({ pos: span.x + span.width, anchor: "right", kind: "text" });
    }
  }

  const candV: Record<VAnchor, { offset: number; val: number }> = {
    left: { offset: 0, val: candidate.x },
    center: { offset: candidate.width / 2, val: candidate.x + candidate.width / 2 },
    right: { offset: candidate.width, val: candidate.x + candidate.width },
  };
  const candH: Record<HAnchor, { offset: number; val: number }> = {
    top: { offset: 0, val: candidate.y },
    center: { offset: candidate.height / 2, val: candidate.y + candidate.height / 2 },
    bottom: { offset: candidate.height, val: candidate.y + candidate.height },
  };

  const kindBias = (k: "page" | "text" | "item") => (k === "item" ? 0 : k === "text" ? 0.0004 : 0.0008);

  let bestDx: { newX: number; guide: SnapGuideLine; score: number } | null = null;
  for (const target of vTargets) {
    const anchors: VAnchor[] =
      target.anchor === "any" ? ["left", "center", "right"] : [target.anchor];
    for (const a of anchors) {
      const dist = Math.abs(candV[a].val - target.pos);
      if (dist <= threshX) {
        const score = dist + kindBias(target.kind);
        if (!bestDx || score < bestDx.score) {
          bestDx = {
            newX: target.pos - candV[a].offset,
            guide: { orientation: "v", pos: target.pos, kind: target.kind },
            score,
          };
        }
      }
    }
  }

  let bestDy: { newY: number; guide: SnapGuideLine; score: number } | null = null;
  for (const target of hTargets) {
    const anchors: HAnchor[] =
      target.anchor === "any" ? ["top", "center", "bottom"] : [target.anchor];
    for (const a of anchors) {
      const dist = Math.abs(candH[a].val - target.pos);
      if (dist <= threshY) {
        const score = dist + kindBias(target.kind);
        if (!bestDy || score < bestDy.score) {
          bestDy = {
            newY: target.pos - candH[a].offset,
            guide: { orientation: "h", pos: target.pos, kind: target.kind },
            score,
          };
        }
      }
    }
  }

  const guides: SnapGuideLine[] = [];
  let outX = candidate.x;
  let outY = candidate.y;
  if (bestDx) {
    outX = bestDx.newX;
    guides.push(bestDx.guide);
  }
  if (bestDy) {
    outY = bestDy.newY;
    guides.push(bestDy.guide);
  }

  return {
    x: Math.max(-0.05, Math.min(0.98, outX)),
    y: Math.max(-0.05, Math.min(0.98, outY)),
    guides,
  };
}
