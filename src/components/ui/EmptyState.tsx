import { LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import EmptyStateMotion from './EmptyStateMotion';
import { buttonVariants } from './button-variants';

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  actionLabel?: string;
  actionHref?: string;
  onAction?: () => void;
  headingLevel?: 'h2' | 'h3';
  className?: string;
}

export default function EmptyState({
  icon: Icon,
  title,
  description,
  actionLabel,
  actionHref,
  onAction,
  headingLevel = 'h2',
  className,
}: EmptyStateProps) {
  const Heading = headingLevel;
  return (
    <EmptyStateMotion
      className={cn(
        'empty-state section-frame flex flex-col items-center justify-center rounded-[var(--radius-surface)] border border-border bg-card px-5 py-16 text-foreground md:py-20',
        className
      )}
    >
      <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-[var(--radius-control)] bg-primary/10 text-primary">
        <Icon aria-hidden="true" className="h-6 w-6" />
      </div>
      <Heading className="mb-2 text-xl font-bold tracking-tight text-foreground">{title}</Heading>
      <p className="mb-6 max-w-md text-center text-sm leading-6 text-muted-foreground">
        {description}
      </p>
      {actionLabel && actionHref && (
        <Link
          href={actionHref}
          className={cn(buttonVariants({ size: 'touch' }), 'transition-colors')}
        >
          <span>{actionLabel}</span>
        </Link>
      )}
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className={cn(buttonVariants({ size: 'touch' }), 'transition-colors')}
        >
          <span>{actionLabel}</span>
        </button>
      )}
    </EmptyStateMotion>
  );
}
