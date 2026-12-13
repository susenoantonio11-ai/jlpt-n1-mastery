"use client";

import { useEffect, useRef } from "react";

/**
 * Lapisan yang ikut bergeser saat halaman di-scroll, padahal induknya fixed. Dipakai tema yang
 * gambarnya hanya untuk bagian atas halaman (mis. Mock Examination): saat panel di bawah dibaca,
 * pemandangan sudah naik keluar layar sehingga panel kaca berada di atas warna cream yang tenang.
 */
export function ScrollAway({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      if (ref.current) ref.current.style.transform = `translate3d(0, ${-Math.round(window.scrollY)}px, 0)`;
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <div ref={ref} className="absolute inset-0 will-change-transform">
      {children}
    </div>
  );
}
