import { cn } from '@/lib/utils';
import { LucideIcon } from 'lucide-react';

interface PageHeaderProps {
  icon: LucideIcon;
  title: string;
  subtitle?: string;
  eyebrow?: string | null;
  description?: string;
  badge?: React.ReactNode;
  className?: string;
  iconBgColor?: string;
  iconBorderColor?: string;
  iconColor?: string;
  gradientFrom?: string;
  centered?: boolean;
  variant?: 'hero' | 'standard' | 'compact';
}

export default function PageHeader({
  icon: Icon,
  title,
  subtitle,
  eyebrow,
  description,
  badge,
  className,
  iconBgColor = 'bg-primary/10',
  iconBorderColor = 'border-primary/20',
  iconColor = 'text-foreground',
  centered = false,
  variant = 'standard',
}: PageHeaderProps) {
  const resolvedEyebrow = eyebrow === undefined ? 'Lunidex' : eyebrow;
  const resolvedDescription = description ?? subtitle;

  return (
    <section className={cn('page-shell page-header', `page-header-${variant}`, centered && 'text-center', className)}>
      <div className="page-header-surface relative overflow-hidden">
        <div className={cn('flex min-w-0 flex-col gap-4 sm:flex-row sm:items-start md:items-center', centered && 'sm:justify-center')}>
          <div className={cn('flex min-w-0 items-center gap-4', centered && 'justify-center')}>
            <div className={cn('page-header-icon flex h-11 w-11 flex-none items-center justify-center rounded-md border', iconBgColor, iconBorderColor)}>
              <Icon aria-hidden="true" className={cn('h-5 w-5', iconColor)} />
            </div>
            <div className={cn('min-w-0 flex-1 space-y-2', centered && 'max-w-3xl')}>
              <div className="space-y-1">
                {resolvedEyebrow && <p className="page-eyebrow">{resolvedEyebrow}</p>}
                <h1 className="page-title break-words text-3xl sm:text-4xl md:text-5xl lg:text-6xl">{title}</h1>
              </div>
              {resolvedDescription && (
                <p className="page-subtitle max-w-2xl">{resolvedDescription}</p>
              )}
            </div>
          </div>
          {badge && <div className="sm:ml-auto flex-none">{badge}</div>}
        </div>
      </div>
    </section>
  );
}
