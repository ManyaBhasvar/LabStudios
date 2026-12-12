"use client";

import { useEffect, useRef } from "react";
import { animate, createScope, stagger } from "animejs";

export interface MotionStaggerGroupProps {
  children: React.ReactNode;
  className?: string;
}

/**
 * Restrained one-time entrance reveal using Anime.js v5 createScope.
 * Content remains visible if JS fails or prefers-reduced-motion is active.
 */
export function MotionStaggerGroup({
  children,
  className,
}: MotionStaggerGroupProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;

    const targets = root.querySelectorAll("[data-animate-item]");
    if (targets.length === 0) return;

    const scope = createScope({
      root,
      mediaQueries: {
        reducedMotion: "(prefers-reduced-motion: reduce)",
      },
    }).add((self) => {
      if (self?.matches.reducedMotion) {
        return;
      }

      animate(targets, {
        opacity: [0.65, 1],
        y: [8, 0],
        duration: 220,
        delay: stagger(35),
        ease: "out(2)",
      });
    });

    return () => {
      scope.revert();
    };
  }, []);

  return (
    <div ref={containerRef} data-motion-surface className={className}>
      {children}
    </div>
  );
}
