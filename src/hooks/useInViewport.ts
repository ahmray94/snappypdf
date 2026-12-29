import { RefObject, useEffect, useState } from "react";

/**
 * Tracks whether an element is within `rootMargin` of the viewport (or an optional scroll root).
 * Used to lazily render heavy PDF/TIFF/PPTX canvases and reclaim off-screen GPU memory.
 */
export function useInViewport(
  ref: RefObject<Element | null>,
  rootMargin = "700px 0px",
  defaultVisible = false
): boolean {
  const [inView, setInView] = useState(defaultVisible);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) {
          setInView(entry.isIntersecting);
        }
      },
      { rootMargin }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, rootMargin]);

  return inView;
}
