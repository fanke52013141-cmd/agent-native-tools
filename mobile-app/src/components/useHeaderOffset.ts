import { useLayoutEffect, useRef } from 'react';

// Keep the floating header and scrollable content aligned across safe areas and text sizes.
export function useHeaderOffset() {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const header = ref.current;
    const page = header?.parentElement;
    if (!header || !page) return;
    const measure = () => {
      const height = header.getBoundingClientRect().height;
      if (height > 0) page.style.setProperty('--header-height', height + 'px');
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  return ref;
}
