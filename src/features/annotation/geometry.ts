import type { AnnotationObject, BBox, Point } from "../../types/domain";
import type { CanvasViewport, ResizeHandle } from "./geometryTypes";

const annotationPalette = ["#0b84f3", "#18a77c", "#e58a12", "#d14fd7", "#e14f5a", "#5969e8", "#00a5b8", "#8a62d3"];

export function annotationColor(label: string) {
  let hash = 0;
  for (let index = 0; index < label.length; index += 1) hash = (hash * 31 + label.charCodeAt(index)) >>> 0;
  return annotationPalette[hash % annotationPalette.length];
}

export function annotationStrokeColor(object: AnnotationObject, fallback = "#cc54d8") {
  const color = object.attributes?.lineColor;
  return typeof color === "string" && /^#[0-9a-fA-F]{6}$/.test(color) ? color : fallback;
}

const annotationShapeNames = {
  bbox: "边界框", polygon: "多边形", oriented_rectangle: "旋转框", circle: "圆",
  line: "线", linestrip: "折线", point: "点", points: "多点", mask: "掩码", classification: "图像分类",
} satisfies Record<AnnotationObject["type"], string>;

export function annotationShapeName(type: AnnotationObject["type"]) {
  return Object.prototype.hasOwnProperty.call(annotationShapeNames, type) ? annotationShapeNames[type] : type;
}

const vertexCounts = {
  polygon: [3], oriented_rectangle: [4, 4], line: [2, 2], linestrip: [2], point: [1, 1], points: [2],
} as const;

export type AnnotationGeometry =
  | { type: "bbox"; bounds: BBox }
  | { type: keyof typeof vertexCounts; points: Point[] }
  | { type: "circle"; points: Point[]; radius: number }
  | { type: "mask"; bounds: BBox; data: string };

function hasPoints(points: Point[] | undefined, min: number, max = Infinity): points is Point[] {
  return Array.isArray(points) && points.length >= min && points.length <= max
    && points.every((point) => point && Number.isFinite(point.x) && Number.isFinite(point.y));
}

function hasExtent(points: Point[]) {
  return points.some(({ x, y }) => x !== points[0].x || y !== points[0].y);
}

export function getAnnotationGeometry(object: AnnotationObject): AnnotationGeometry | null {
  const { type, bbox, points, maskData } = object;
  switch (type) {
    case "bbox":
      return bbox && [bbox.x, bbox.y, bbox.width, bbox.height].every(Number.isFinite)
        && bbox.width > 0 && bbox.height > 0 ? { type, bounds: bbox } : null;
    case "circle": {
      if (!hasPoints(points, 2, 2)) return null;
      const radius = pointDistance(points[0], points[1]);
      return radius > 0 && Number.isFinite(radius) ? { type, points, radius } : null;
    }
    case "mask": {
      if (!hasPoints(points, 2, 2) || typeof maskData !== "string" || !maskData) return null;
      const [{ x, y }, end] = points;
      const width = end.x - x;
      const height = end.y - y;
      return width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height)
        ? { type, bounds: { x, y, width, height }, data: maskData } : null;
    }
    case "polygon":
    case "oriented_rectangle":
    case "line":
    case "linestrip":
    case "point":
    case "points": {
      const [min, max] = vertexCounts[type];
      const vertices = type === "polygon" ? object.polygon : points;
      if (!hasPoints(vertices, min, max)) return null;
      if (type !== "point" && type !== "points" && !hasExtent(vertices)) return null;
      return { type, points: vertices };
    }
    default:
      return null;
  }
}

export function clamp(value: number, min: number, max: number) { return Math.max(min, Math.min(max, value)); }

export function normalizeBox(start: Point, end: Point): BBox {
  return { x: Number(Math.min(start.x, end.x).toFixed(1)), y: Number(Math.min(start.y, end.y).toFixed(1)), width: Number(Math.abs(end.x - start.x).toFixed(1)), height: Number(Math.abs(end.y - start.y).toFixed(1)) };
}

export function pointDistance(left: Point, right: Point) { return Math.hypot(left.x - right.x, left.y - right.y); }

export function translateShapePoints(object: AnnotationObject, points: Point[], dx: number, dy: number, width: number, height: number): Point[] {
  if (!points.length) return points;
  let minX = Math.min(...points.map((point) => point.x));
  let maxX = Math.max(...points.map((point) => point.x));
  let minY = Math.min(...points.map((point) => point.y));
  let maxY = Math.max(...points.map((point) => point.y));
  if (object.type === "circle" && points.length === 2) {
    const radius = pointDistance(points[0], points[1]);
    minX = points[0].x - radius; maxX = points[0].x + radius;
    minY = points[0].y - radius; maxY = points[0].y + radius;
  }
  const boundedDx = clamp(dx, -minX, width - maxX);
  const boundedDy = clamp(dy, -minY, height - maxY);
  return points.map((point) => ({ x: Number((point.x + boundedDx).toFixed(1)), y: Number((point.y + boundedDy).toFixed(1)) }));
}

export function resizeBox(original: BBox, dx: number, dy: number, handle: ResizeHandle, imageWidth: number, imageHeight: number): BBox {
  const minSize = 3;
  let left = original.x; let top = original.y; let right = original.x + original.width; let bottom = original.y + original.height;
  if (handle.includes("w")) left = clamp(left + dx, 0, right - minSize);
  if (handle.includes("e")) right = clamp(right + dx, left + minSize, imageWidth);
  if (handle.includes("n")) top = clamp(top + dy, 0, bottom - minSize);
  if (handle.includes("s")) bottom = clamp(bottom + dy, top + minSize, imageHeight);
  return { x: Number(left.toFixed(1)), y: Number(top.toFixed(1)), width: Number((right - left).toFixed(1)), height: Number((bottom - top).toFixed(1)) };
}

export function bboxHandles(box: BBox) {
  return [{ handle: "nw" as const, x: box.x, y: box.y }, { handle: "ne" as const, x: box.x + box.width, y: box.y }, { handle: "sw" as const, x: box.x, y: box.y + box.height }, { handle: "se" as const, x: box.x + box.width, y: box.y + box.height }];
}

export function isEditableShortcutTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(target.closest("input, textarea, select, [contenteditable='true']"));
}

export function fitCanvasViewport(imageWidth: number, imageHeight: number, canvasWidth: number, canvasHeight: number): CanvasViewport {
  const padding = 36;
  const scale = clamp(Math.min(Math.max(1, canvasWidth - padding * 2) / imageWidth, Math.max(1, canvasHeight - padding * 2) / imageHeight, 1), 0.1, 8);
  return { scale, offsetX: Math.round((canvasWidth - imageWidth * scale) / 2), offsetY: Math.round((canvasHeight - imageHeight * scale) / 2) };
}

export function zoomCanvasViewport(viewport: CanvasViewport, nextScale: number, focalPoint: Point): CanvasViewport {
  const scale = clamp(nextScale, 0.1, 8);
  const imageX = (focalPoint.x - viewport.offsetX) / viewport.scale;
  const imageY = (focalPoint.y - viewport.offsetY) / viewport.scale;
  return { scale, offsetX: focalPoint.x - imageX * scale, offsetY: focalPoint.y - imageY * scale };
}

export function pointToSegmentDistance(point: Point, start: Point, end: Point) {
  const dx = end.x - start.x; const dy = end.y - start.y; const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared === 0) return pointDistance(point, start);
  const ratio = clamp(((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared, 0, 1);
  return pointDistance(point, { x: start.x + ratio * dx, y: start.y + ratio * dy });
}

export function pointInPolygon(point: Point, polygon: Point[]) {
  let inside = false;
  for (let current = 0, previous = polygon.length - 1; current < polygon.length; previous = current++) {
    const currentPoint = polygon[current]; const previousPoint = polygon[previous];
    const crosses = (currentPoint.y > point.y) !== (previousPoint.y > point.y) && point.x < ((previousPoint.x - currentPoint.x) * (point.y - currentPoint.y)) / (previousPoint.y - currentPoint.y) + currentPoint.x;
    if (crosses) inside = !inside;
  }
  return inside;
}
