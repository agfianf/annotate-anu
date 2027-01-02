/** What needs a look: annotations that are probably wrong, and bad images, with samples of each kind. */

import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { PanelError } from '@/components/home/parts';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/button-variants';
import { Remark } from '@/components/versions/Remark';
import { MOST_IMAGES_IN_SET } from '@/lib/annotate-set';
import { formatRelativeTime, plural } from '@/lib/format';
import { lookQuery, type Look } from '@/lib/overview-client';
import { LOOK_KINDS, MOST_IN_ADDRESS } from '@/lib/overview-figures';
import { cn } from '@/lib/utils';
import type { PanelProps } from '../panel';
import { Nothing } from './figure-parts';
import { LookTile } from './LookTile';
import { useLookActions } from './useLookActions';

const MOST_SAMPLES = 5;
const ROOM = 'p-4 sm:px-6 sm:py-5';
/** The kinds stand on the left as soon as there is room for them. */
const SPLIT = 'flex-1 @min-[760px]:grid @min-[760px]:grid-cols-[minmax(0,292px)_minmax(0,1fr)]';
/** Two samples beside each other, then three, then up to five. What would begin a second row is left out, but for the narrowest panels. */
const SAMPLES = 'grid grid-cols-2 gap-3 @min-[440px]:grid-cols-3 @min-[1000px]:grid-cols-(--samples) [&>:nth-child(5)]:hidden @min-[440px]:[&>:nth-child(4)]:hidden @min-[1000px]:[&>*]:block!';

type Kind = Look['kinds'][number];

const ownText = (isOwn: boolean) => (isOwn ? ' Only what is in your own jobs.' : '');

function Detail({ project, kind: { kind, images, samples }, lookedAt, isOwn }: { project: PanelProps['project']; kind: Kind; lookedAt: string | null; isOwn: boolean }) {
  const { title, text } = LOOK_KINDS[kind];
  const { busy, isAllowed, prepare, showInExplore, fixAsSet } = useLookActions(project.id, kind, lookedAt);
  const asked = { size: 'sm', onPointerEnter: prepare, onFocus: prepare, disabled: busy !== null } as const;
  const [first] = samples;
  return (
    <div className={cn('min-w-0', ROOM)}>
      <div className="mb-4 flex flex-wrap items-start gap-x-4 gap-y-3">
        <div className="min-w-0 flex-[1_1_240px]">
          <h3 className="type-finding text-gray-900">{title}</h3>
          <p className="text-sm text-gray-600">
            {text}
            {ownText(isOwn)}
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          {isAllowed && (
            <Button {...asked} variant="outline" onClick={() => void showInExplore()} isLoading={busy === 'explore'} title={images > MOST_IN_ADDRESS ? `Explore takes ${MOST_IN_ADDRESS} chosen images at most` : undefined}>
              {images > MOST_IN_ADDRESS ? `Show ${MOST_IN_ADDRESS} in Explore` : 'Show in Explore'}
            </Button>
          )}
          {project.user_role !== 'viewer' && images === 1 && first ? (
            <Link to="/annotation" search={{ jobId: String(first.job.id), imageId: first.image_id }} className={buttonVariants({ variant: 'open', size: 'sm' })}>
              Fix it
            </Link>
          ) : (
            project.user_role !== 'viewer' &&
            isAllowed && (
              <Button {...asked} variant="open" onClick={() => void fixAsSet()} isLoading={busy === 'set'} title="Open them together as a new temporary set in a new tab, whatever jobs they are in">
                Fix {images > MOST_IMAGES_IN_SET ? 'the first' : 'these'} {Math.min(images, MOST_IMAGES_IN_SET).toLocaleString()} as a set
              </Button>
            )
          )}
        </div>
      </div>
      <div className={SAMPLES} style={{ '--samples': `repeat(${Math.max(3, Math.min(samples.length, MOST_SAMPLES))}, minmax(0, 1fr))` } as React.CSSProperties}>
        {samples.slice(0, MOST_SAMPLES).map((sample, index) => (
          <LookTile key={`${sample.image_id}-${index}`} kind={kind} sample={sample} />
        ))}
      </div>
    </div>
  );
}

function Skeleton() {
  return (
    <div role="status" aria-label="Loading" className={SPLIT}>
      <div className="grid @min-[480px]:grid-cols-2 @min-[760px]:block @min-[760px]:border-r @min-[760px]:border-rule">
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="h-[55px] space-y-2 border-b border-rule px-4 py-2.5 sm:px-6">
            <div className="skeleton h-4 w-32" />
            <div className="skeleton h-3 w-20" />
          </div>
        ))}
      </div>
      <div className={ROOM}>
        <div className="skeleton mb-2 h-6 w-40" />
        <div className="skeleton mb-5 h-4 w-72 max-w-full" />
        <div className="h-[42px] @min-[650px]:hidden" />
        <div className={SAMPLES} style={{ '--samples': 'repeat(5, minmax(0, 1fr))' } as React.CSSProperties}>
          {Array.from({ length: MOST_SAMPLES }, (_, index) => (
            <div key={index}>
              <div className="skeleton aspect-[1.1]" />
              <div className="mt-2 h-[34px]" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function LookPanel({ project }: PanelProps) {
  const query = useQuery(lookQuery(project.id));
  const [chosen, setChosen] = useState<Kind['kind'] | null>(null);
  const { data: look } = query;
  const isOwn = project.user_role === 'annotator';

  if (!look) return query.error ? <PanelError title="Could not load what needs a look" query={query} /> : <div className="@container flex min-w-0 flex-1 flex-col"><Skeleton /></div>;

  const kinds = look.kinds.filter(({ objects, images }) => objects > 0 || images > 0);
  const hasFailed = look.state === 'failed';
  if (!look.looked_at && hasFailed) return <PanelError title="The look at the annotations did not finish" query={{ ...query, error: null }} />;
  if (!look.looked_at) {
    return (
      <div role="status" className={cn('flex-1', ROOM)}>
        <Nothing title="Nobody has looked yet, so it starts now">It goes over all annotations in the background, and what it finds comes here by itself.</Nothing>
      </div>
    );
  }
  // By its name, because a new look can take away the one that was chosen, or put others before it
  const shown = kinds.find(({ kind }) => kind === chosen) ?? kinds[0];
  return (
    <div className="@container flex min-w-0 flex-1 flex-col">
      {hasFailed && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-rule px-4 py-2 sm:px-6">
          <Remark tone="bad">The last look did not finish, so this can be out of date.</Remark>
          <button type="button" onClick={() => void query.refetch()} disabled={query.isFetching} className="rounded-xs text-sm font-medium text-brand-700 hover:underline disabled:opacity-50">
            Try again
          </button>
        </div>
      )}
      {!shown ? (
        <div className={ROOM}>
          <Nothing title={isOwn ? 'Nothing looks wrong in your own jobs' : 'Nothing looks wrong'}>Nothing is drawn twice, far too large or tiny, no model was unsure, and no image is bad or left without an object.</Nothing>
        </div>
      ) : (
        <div className={SPLIT}>
          <div role="group" aria-label="What to look at" className="grid content-start border-rule @min-[480px]:grid-cols-2 @min-[760px]:grid-cols-1 @min-[760px]:border-r">
            {kinds.map(({ kind, objects, images }) => (
              <button
                key={kind}
                type="button"
                aria-pressed={kind === shown.kind}
                onClick={() => setChosen(kind)}
                className={cn(
                  'grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 border-b border-rule px-4 py-[9px] text-left focus-visible:-outline-offset-2 sm:px-6 @min-[480px]:last:odd:col-span-2 @min-[480px]:odd:border-r @min-[760px]:odd:border-r-0 @min-[760px]:last:odd:col-span-1',
                  kind === shown.kind ? 'bg-brand-50 shadow-[inset_2px_0_0_var(--color-brand-500)]' : 'hover:bg-band'
                )}
              >
                <span className="type-name truncate text-gray-900">{LOOK_KINDS[kind].title}</span>
                <span className="type-figure pt-0.5 text-gray-900">{(LOOK_KINDS[kind].isOfImages ? images : objects).toLocaleString()}</span>
                <span className="col-span-2 text-xs text-gray-600">{LOOK_KINDS[kind].isOfImages ? (images === 1 ? 'image' : 'images') : `on ${plural(images, 'image')}`}</span>
              </button>
            ))}
          </div>
          <Detail key={shown.kind} project={project} kind={shown} lookedAt={look.looked_at} isOwn={isOwn} />
        </div>
      )}
    </div>
  );
}

/** How old what the panel shows is. */
export function LookEnd({ project }: PanelProps) {
  const { data: look } = useQuery(lookQuery(project.id));
  if (!look) return null;
  return (
    <span role="status" className="type-figure font-normal text-gray-600">
      {look.state === 'never' || look.state === 'running' ? (look.looked_at ? 'Looking again' : 'Looking') : look.looked_at && formatRelativeTime(look.looked_at)}
    </span>
  );
}
