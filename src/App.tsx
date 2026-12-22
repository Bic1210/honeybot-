/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useRef, useState } from 'react';
import { SculptureEngine } from './scene/SculptureEngine';
import { SCULPTURE_CONFIG } from './scene/sculptureConfig';

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let engine: SculptureEngine | null = null;
    try {
      engine = new SculptureEngine(container, SCULPTURE_CONFIG, (lost) => {
        setWebglUnavailable(lost);
      });
    } catch (err) {
      console.error('SculptureEngine initialization failed:', err);
      setWebglUnavailable(true);
    }

    return () => {
      engine?.dispose();
    };
  }, []);

  return (
    <main
      className="relative w-screen h-screen overflow-hidden"
      aria-label="Interactive 3D 5x5 lavender keycap puzzle sculpture"
    >
      <div ref={mountRef} className="w-full h-full" />

      {webglUnavailable && (
        <div
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center pointer-events-none"
        >
          <svg
            viewBox="0 0 320 320"
            className="w-64 h-64 opacity-70"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            <polygon
              points="160,40 264,100 264,220 160,280 56,220 56,100"
              fill="#ece4f9"
              stroke="#c9b8ec"
              strokeWidth="2"
            />
            <polygon
              points="160,76 232,118 232,202 160,244 88,202 88,118"
              fill="#f8f5fd"
              stroke="#d7caf2"
              strokeWidth="1.5"
            />
          </svg>
        </div>
      )}
    </main>
  );
}
