import {
  useLayoutEffect,
  useRef,
  useState,
  type MouseEventHandler,
  type ReactNode,
  type RefObject,
} from "react";

export interface ElementSize {
  width: number;
  height: number;
  /** true sobald mindestens eine positive DOM-/ResizeObserver-Messung vorliegt. */
  measured: boolean;
}

export interface UseElementSizeOptions<T extends HTMLElement = HTMLDivElement> {
  /** Optionaler externer Ref (z. B. wenn der Container bereits für Tooltip-Koordinaten referenziert wird). */
  ref?: RefObject<T | null>;
  /** Fallback-Breite vor der ersten realen Messung in CSS-Pixeln (Standard: 640). */
  initialWidth?: number;
  /** Fallback-Höhe vor der ersten realen Messung in CSS-Pixeln (Standard: 192). */
  initialHeight?: number;
}

export interface UseContainerWidthOptions<T extends HTMLElement = HTMLDivElement> {
  ref?: RefObject<T | null>;
  initialWidth?: number;
}

export interface ResponsiveChartContainerProps {
  /** Render-Funktion erhält die 1:1-Pixelmaße des Containers für skalierungsfreies SVG-Rendering. */
  children: (size: ElementSize) => ReactNode;
  /** Fallback-Breite vor der ersten Messung (Standard: 640). */
  initialWidth?: number;
  /** Fallback-Höhe, falls CSS-Höhe nicht messbar ist (Standard: 192). */
  initialHeight?: number;
  /** Klassen für den äußeren Container (Standard: "h-48"). */
  className?: string;
  /** Optionaler externer Ref auf das äußere Container-Element. */
  containerRef?: RefObject<HTMLDivElement | null>;
  onMouseLeave?: MouseEventHandler<HTMLDivElement>;
}

/**
 * Misst Breite und Höhe eines DOM-Elements per ResizeObserver (mit synchroner
 * Vorab-Messung in useLayoutEffect gegen Layout-Flicker und sauberem Cleanup).
 */
export function useElementSize<T extends HTMLElement = HTMLDivElement>(
  options: UseElementSizeOptions<T> = {},
): ElementSize & { ref: RefObject<T | null> } {
  const {
    ref: externalRef,
    initialWidth = 640,
    initialHeight = 192,
  } = options;
  const internalRef = useRef<T | null>(null);
  const targetRef = externalRef ?? internalRef;

  const [size, setSize] = useState<ElementSize>({
    width: initialWidth,
    height: initialHeight,
    measured: false,
  });

  useLayoutEffect(() => {
    const el = targetRef.current;
    if (!el) return;

    const applySize = (rawWidth: number, rawHeight: number) => {
      const nextWidth = Math.round(rawWidth);
      const nextHeight = Math.round(rawHeight);
      if (nextWidth <= 0) return;

      setSize((prev) => {
        const resolvedHeight = nextHeight > 0 ? nextHeight : prev.height;
        if (
          prev.measured &&
          prev.width === nextWidth &&
          prev.height === resolvedHeight
        ) {
          return prev;
        }
        return {
          width: nextWidth,
          height: resolvedHeight,
          measured: true,
        };
      });
    };

    const measureFromDom = () => {
      const rect = el.getBoundingClientRect();
      const width = rect.width > 0 ? rect.width : el.clientWidth;
      const height = rect.height > 0 ? rect.height : el.clientHeight;
      applySize(width, height);
    };

    measureFromDom();

    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (entry) {
          const { width, height } = entry.contentRect;
          if (width > 0) {
            applySize(width, height);
            return;
          }
        }
        measureFromDom();
      });
      observer.observe(el);
      return () => {
        observer.disconnect();
      };
    }

    if (typeof window !== "undefined") {
      window.addEventListener("resize", measureFromDom);
      return () => {
        window.removeEventListener("resize", measureFromDom);
      };
    }

    return undefined;
  }, [targetRef, initialWidth, initialHeight]);

  return {
    ref: targetRef,
    width: size.width,
    height: size.height,
    measured: size.measured,
  };
}

/**
 * Schlanker Hook, der nur die gemessene Container-Breite (inkl. Fallback) zurückgibt.
 */
export function useContainerWidth<T extends HTMLElement = HTMLDivElement>(
  options: UseContainerWidthOptions<T> = {},
): { ref: RefObject<T | null>; width: number; measured: boolean } {
  const { ref, width, measured } = useElementSize<T>({
    ref: options.ref,
    initialWidth: options.initialWidth,
  });
  return { ref, width, measured };
}

/**
 * Berechnet eine gleichmäßige Schrittweite zum Ausdünnen von X-Achsen-Labels
 * bei schmalen Viewports.
 */
export function computeTickStep(
  count: number,
  availableWidth: number,
  minLabelWidthPx = 56,
): number {
  if (count <= 1 || availableWidth <= 0 || minLabelWidthPx <= 0) {
    return 1;
  }
  const maxTicks = Math.max(2, Math.floor(availableWidth / minLabelWidthPx));
  if (count <= maxTicks) {
    return 1;
  }
  return Math.ceil(count / maxTicks);
}

/**
 * Volle-Breite-Wrapper (`w-full min-w-0`), der die tatsächlich gemessene Breite/Höhe
 * als 1:1-CSS-Pixel an SVG-Charts weiterreicht (kein `viewBox`-Scaling, kein `max-w-*`).
 */
export function ResponsiveChartContainer({
  children,
  initialWidth = 640,
  initialHeight = 192,
  className = "h-48",
  containerRef,
  onMouseLeave,
}: ResponsiveChartContainerProps) {
  const { ref, width, height, measured } = useElementSize<HTMLDivElement>({
    ref: containerRef,
    initialWidth,
    initialHeight,
  });

  return (
    <div
      ref={ref}
      className={`relative w-full min-w-0 ${className}`.trim()}
      style={{ contain: "inline-size" }}
      onMouseLeave={onMouseLeave}
    >
      {children({ width, height, measured })}
    </div>
  );
}
