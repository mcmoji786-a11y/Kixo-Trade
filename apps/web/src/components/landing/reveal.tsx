"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

const useIso = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Fades and rises its children in once they scroll into view. One entrance, no loops.
 *  Content is visible by default: only a block that starts below the fold waits for the
 *  scroll, so a slow device or a missed event never leaves an empty page. */
export function Reveal({
  children,
  delay = 0,
  className = "",
}: {
  children: React.ReactNode;
  delay?: number;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"shown" | "waiting" | "in">("shown");

  useIso(() => {
    const el = ref.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (el.getBoundingClientRect().top < window.innerHeight * 0.9) return;
    setState("waiting");
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setState("in");
          io.disconnect();
        }
      },
      { rootMargin: "0px 0px 120px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div ref={ref} className={`${state === "waiting" ? "reveal" : state === "in" ? "reveal in" : ""} ${className}`} style={state === "in" ? { transitionDelay: `${delay}ms` } : undefined}>
      {children}
    </div>
  );
}
