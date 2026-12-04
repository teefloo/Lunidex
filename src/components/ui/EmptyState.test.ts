import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('./button', () => ({
  buttonVariants: () => {
    throw new Error('A client button function was called during server rendering');
  },
}));

import { UserX } from 'lucide-react';
import EmptyState from './EmptyState';

describe('EmptyState', () => {
  it('renders a link action without calling a client-only button function', () => {
    const markup = renderToStaticMarkup(createElement(EmptyState, {
      icon: UserX,
      title: 'Profile not found',
      description: 'This profile is unavailable.',
      actionLabel: 'Home',
      actionHref: '/',
    }));

    expect(markup).toContain('Profile not found');
    expect(markup).toContain('href="/"');
    expect(markup).toContain('min-h-11');
  });
});
