'use client';

import { useEffect, useState } from 'react';
import { HeaderLogo } from './HeaderLogo';
import { HeaderDesktopNav } from './HeaderDesktopNav';
import { HeaderActions } from './HeaderActions';
import { HeaderMobileNav } from './HeaderMobileNav';
import { SyncWriteIndicator } from '@/components/auth/SyncWriteIndicator';

export type HeaderVariant = 'default' | 'landing';

export interface HeaderProps {
  variant?: HeaderVariant;
}

export default function Header({ variant = 'default' }: HeaderProps) {
  const [landingScrolled, setLandingScrolled] = useState(false);
  const scrolled = variant === 'default' || landingScrolled;

  useEffect(() => {
    if (variant !== 'landing') return;

    const onScroll = () => {
      setLandingScrolled(window.scrollY > 16);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [variant]);

  return (
    <header
      className="site-header fixed inset-x-0 top-0 z-50 pt-[env(safe-area-inset-top)]"
      data-variant={variant}
      data-scrolled={scrolled ? 'true' : 'false'}
    >
      <div className="site-header-backdrop" aria-hidden="true" />
      <div className="pointer-events-none absolute right-3 top-full z-[52] mt-2 sm:right-6 lg:right-8 [&>*]:pointer-events-auto">
        <SyncWriteIndicator />
      </div>
      <div className="site-header-bar relative z-[1] mx-auto w-full max-w-[92rem] px-4 sm:px-6 lg:px-8">
        <HeaderLogo />
        <HeaderDesktopNav />
        <div className="site-header-utilities flex shrink-0 items-center justify-end gap-1.5" data-search-slot-ready="true">
          <HeaderActions />
          <HeaderMobileNav />
        </div>
      </div>
    </header>
  );
}
