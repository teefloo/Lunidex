'use client';

import { MotionConfig } from 'framer-motion';
import type { ReactNode } from 'react';

interface HomeMotionProviderProps {
  children: ReactNode;
}

export function HomeMotionProvider({ children }: HomeMotionProviderProps) {
  return (
    <MotionConfig reducedMotion="user">
      {children}
    </MotionConfig>
  );
}
