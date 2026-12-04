import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { AnnotationObject, DatasetImage, Point } from "../../types/domain";
import { annotationColor, annotationShapeName, annotationStrokeColor, clamp, getAnnotationGeometry } from "./geometry";
import type { AnnotationGeometry } from "./geometry";

type OverlayImage = Pick<DatasetImage, "width" | "height" | "fileName">;
type VisibleAnnotation = { object: AnnotationObject; geometry: AnnotationGeometry };

export function getReadOnlyAnnotations(objects: readonly AnnotationObject[] = []) {
  const visible: VisibleAnnotation[] = [];
  const classifications: AnnotationObject[] = [];
  const undrawable: AnnotationObject[] = [];
  for (const object of objects) {
    const geometry = getAnnotationGeometry(object);
    if (geometry) visible.push({ object, geometry });
    else if (object.type === "classification") classifications.push(object);
    else undrawable.push(object);
  }
  return { visible, classifications, undrawable };
}

export function useReadOnlyAnnotations(objects: readonly AnnotationObject[] | undefined) {
  const annotations = useMemo(() => getReadOnlyAnnotations(objects), [objects]);
  const [maskFailures, setMaskFailures] = useState<{ source: typeof objects; ids: Set<string> }>();
  const failedMasks = maskFailures && maskFailures.source === objects
    ? annotations.visible.filter(({ object }) => maskFailures.ids.has(object.id)).map(({ object }) => object)
    : [];

  function reportMaskError(id: string) {
    setMaskFailures((current) => {
      if (current && current.source === objects) {
        if (current.ids.has(id)) return current;
        return { source: objects, ids: new Set([...current.ids, id]) };
      }
      return { source: objects, ids: new Set([id]) };
    });
  }

  return { ...annotations, failedMasks, reportMaskError };
}

export function ReadOnlyAnnotationNotice({ classifications, undrawable, failedMasks }: Pick<
  ReturnType<typeof useReadOnlyAnnotations>, "classifications" | "undrawable" | "failedMasks"
>) {
  return <>
    {classifications.length > 0 && <p>图像级分类（无几何叠加）：{classifications.map(({ label }) => label).join("、")}</p>}
    {undrawable.length > 0 && <p role="status">
      无法绘制的标注：{undrawable.map(({ label, type }) => `${label}（${annotationShapeName(type)}）`).join("、")}
    </p>}
    {failedMasks.length > 0 && <p role="status">
      掩码图层无法读取，当前仅显示范围：{failedMasks.map(({ label }) => label).join("、")}
    </p>}
  </>;
}

export function ReadOnlyAnnotationSvg({ image, annotations, thumbnail, onMaskError }: {
  image: OverlayImage;
  annotations: readonly VisibleAnnotation[];
  thumbnail?: boolean;
  onMaskError?: (id: string) => void;
}) {
  if (!annotations.length) return null;
  return <svg
    aria-label={`${image.fileName} 标注预览`}
    className={thumbnail ? "thumbnail-annotations" : "preview-annotations"}
    preserveAspectRatio={thumbnail ? "xMidYMid slice" : "none"}
    viewBox={`0 0 ${image.width || 640} ${image.height || 480}`}
  >
    {annotations.map(({ object, geometry }) => {
      const color = annotationStrokeColor(object, annotationColor(object.label));
      const shapeName = geometry.type === "bbox" ? "标注框" : `${annotationShapeName(geometry.type)}标注`;
      const label = `${image.fileName} ${shapeName} ${object.label}`;
      const stroke = { stroke: color, strokeWidth: 2, vectorEffect: "non-scaling-stroke", fill: "none" };
      switch (geometry.type) {
        case "bbox":
          return <rect key={object.id} aria-label={label} {...geometry.bounds} {...stroke} fill={`${color}20`} />;
        case "polygon":
        case "oriented_rectangle":
          return <polygon key={object.id} aria-label={label} points={pointList(geometry.points)} {...stroke} fill={`${color}26`} />;
        case "circle":
          return <circle key={object.id} aria-label={label} cx={geometry.points[0].x} cy={geometry.points[0].y} r={geometry.radius} {...stroke} />;
        case "line":
        case "linestrip":
          return <polyline key={object.id} aria-label={label} points={pointList(geometry.points)} {...stroke} />;
        case "point":
        case "points":
          return <g key={object.id} aria-label={label}>
            {geometry.points.map(({ x, y }, index) => <circle key={index} cx={x} cy={y} r={1} {...stroke} strokeWidth={6} fill={color} />)}
          </g>;
        case "mask":
          return <g key={object.id} aria-label={label}>
            <image {...geometry.bounds} href={`data:image/png;base64,${geometry.data}`} opacity={0.55}
              preserveAspectRatio="none" onError={() => onMaskError?.(object.id)} />
            <rect {...geometry.bounds} {...stroke} />
          </g>;
      }
    })}
  </svg>;
}

function pointList(points: Point[]) {
  return points.map(({ x, y }) => `${x},${y}`).join(" ");
}

function labelAnchor(geometry: AnnotationGeometry) {
  if (geometry.type === "bbox" || geometry.type === "mask") return geometry.bounds;
  const [point] = geometry.points;
  return geometry.type === "circle" ? { x: point.x - geometry.radius, y: point.y - geometry.radius } : point;
}

function ReadOnlyAnnotationLabels({ image, annotations }: { image: OverlayImage; annotations: readonly VisibleAnnotation[] }) {
  const layerRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    const labels = Array.from(layer.querySelectorAll("span"), (node, index) => ({
      node, anchor: labelAnchor(annotations[index].geometry),
    }));

    const positionLabels = () => {
      const { clientWidth: width, clientHeight: height } = layer;
      const padding = 2;
      const positions = labels.map(({ node, anchor }) => {
        const x = clamp(anchor.x / (image.width || 640), 0, 1) * width;
        const y = clamp(anchor.y / (image.height || 480), 0, 1) * height;
        const above = y - node.offsetHeight - padding;
        return {
          node,
          left: clamp(x + padding, padding, width - node.offsetWidth - padding),
          top: clamp(above >= padding ? above : y + padding, padding, height - node.offsetHeight - padding),
        };
      });
      positions.forEach(({ node, left, top }) => {
        node.style.left = `${left}px`;
        node.style.top = `${top}px`;
      });
    };

    positionLabels();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(positionLabels);
    observer.observe(layer);
    labels.forEach(({ node }) => observer.observe(node));
    return () => observer.disconnect();
  }, [annotations, image.width, image.height]);

  return <div ref={layerRef} className="preview-annotation-labels" aria-hidden="true">
    {annotations.map(({ object }) => <span key={object.id} title={object.label}>{object.label}</span>)}
  </div>;
}

export function ReadOnlyAnnotationOverlay({ image, annotations, onMaskError }: {
  image: OverlayImage;
  annotations: readonly VisibleAnnotation[];
  onMaskError: (id: string) => void;
}) {
  if (!annotations.length) return null;
  return <div className="preview-annotation-layer">
    <ReadOnlyAnnotationSvg image={image} annotations={annotations} onMaskError={onMaskError} />
    <ReadOnlyAnnotationLabels image={image} annotations={annotations} />
  </div>;
}
