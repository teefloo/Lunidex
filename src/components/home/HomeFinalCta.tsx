'use client';

import { useRef, type ReactNode } from 'react';
import { motion, useReducedMotion, useScroll, useSpring, useTransform } from 'framer-motion';

interface HomeFinalCtaProps {
  children: ReactNode;
}

export function HomeFinalCta({ children }: HomeFinalCtaProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const sectionRef = useRef<HTMLElement | null>(null);

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start end', 'end end'],
  });
  const smoothProgress = useSpring(scrollYProgress, {
    stiffness: 130,
    damping: 26,
    mass: 0.45,
  });

  const y = useTransform(smoothProgress, [0, 0.85], prefersReducedMotion ? [0, 0] : [24, 0]);
  const lightOpacity = useTransform(smoothProgress, [0, 0.9], prefersReducedMotion ? [0.6, 0.6] : [0, 1]);

  return (
    <section
      ref={sectionRef}
      className="home-final-cta"
      aria-labelledby="home-final-cta-title"
    >
      <motion.span
        className="home-final-cta-light"
        style={{ opacity: lightOpacity }}
        aria-hidden="true"
      />
      <motion.div
        className="home-final-cta-inner"
        style={{ y }}
      >
        {children}
      </motion.div>
    </section>
  );
}
