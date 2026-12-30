'use client';

import { motion, useReducedMotion, useScroll, useSpring } from 'framer-motion';

export function HomeScrollProgress() {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 140,
    damping: 28,
    restDelta: 0.001,
  });

  if (prefersReducedMotion) return null;

  return (
    <div className="home-scroll-progress" aria-hidden="true">
      <motion.span className="home-scroll-progress-bar" style={{ scaleX }} />
    </div>
  );
}
