/** What the images are like: light and sharpness, tags and sizes. */

import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { barsFilter, placeOf } from '@/components/analytics/boards/board-logic';
import { LIGHT_CHARTS, QUALITY_CHARTS, type ImageChart } from '@/components/analytics/boards/image/quality-charts';
import { valueTicks, withUnit } from '@/components/analytics/boards/range-logic';
import { imageBoardQuery } from '@/lib/board-queries';
import { plural } from '@/lib/format';
import { imageSizes, joinBars, PROBLEMS, problemFinding, sizeFinding, sizeName, tagFinding } from '@/lib/overview-figures';
import type { ImageBoardData } from '@/types/explore-boards';
import type { PanelProps } from '../panel';
import { explorePlace } from './explore-places';
import { BarRows, ChartsLink, Columns, End, Figure, Nothing } from './figure-parts';

const FINDING = 'type-finding mb-4 text-gray-900 [overflow-wrap:anywhere]';

const NoImages = ({ project }: { project: PanelProps['project'] }) => (
  <Nothing title="The project has no images yet" action={<Link to="/dashboard/projects/$projectId" params={{ projectId: String(project.id) }} search={{ tab: 'tasks' }} className="hover:underline">Go to the tasks</Link>}>
    They come in with a task.
  </Nothing>
);

const useImages = (projectId: number) => useQuery(imageBoardQuery(String(projectId), {}, false));

// Their limits, scales and words are those of Explore
const CHARTS = [...LIGHT_CHARTS, ...QUALITY_CHARTS].filter(({ name }) => name === 'brightness' || name === 'laplacian');

/** A chart of Explore in small: every two of its bars are one. */
function SmallChart({ projectId, chart, board }: { projectId: number; chart: ImageChart; board: ImageBoardData }) {
  const { name, title, measure, zones = [] } = chart;
  const bars = joinBars(board.bars[name], 2);
  const { edges, counts } = bars;
  const say = (bar: number) => {
    const [from, to] = [edges[bar], edges[bar + 1]].map((edge) => withUnit(edge, measure));
    const isProblem = zones.some(([low, high]) => edges[bar] >= low && edges[bar + 1] <= high);
    return `${plural(counts[bar], 'image')}, ${title.toLowerCase()} ${bar === counts.length - 1 ? `${from} or more` : bar === 0 ? `up to ${to}` : `${from} to ${to}`}${isProblem ? ', a problem' : ''}`;
  };
  return (
    <div>
      <h4 className="type-name mb-3 text-gray-900">{title}</h4>
      <Columns
        projectId={projectId}
        label={title}
        size="small"
        ticks={valueTicks(edges, measure, chart)}
        zones={zones.map(([from, to]) => [placeOf(edges, from), placeOf(edges, to)])}
        columns={counts.map((count, bar) => ({ count, say: say(bar), filters: barsFilter(name, bars, bar, bar) }))}
      />
    </div>
  );
}

export function LightPanel({ project }: PanelProps) {
  return (
    <Figure query={useImages(project.id)} what="the light and sharpness" height="h-[400px] @min-[460px]:h-[228px] @min-[680px]:h-[198px]">
      {(board) => {
        const { check, issues } = board;
        if (board.total === 0) return <NoImages project={project} />;
        if (check.measured === 0) {
          return (
            <Nothing title="The images were not checked yet" action={<ChartsLink projectId={project.id} board="dataset-stats">{project.user_role === 'viewer' ? 'See the images in Explore' : 'Start the check in Explore'}</ChartsLink>}>
              The check measures light and sharpness, and finds images that are the same. {project.user_role === 'viewer' && 'Somebody who annotates in this project can start it.'}
            </Nothing>
          );
        }
        return (
          <>
            <h3 className={FINDING}>{problemFinding(issues)}</h3>
            <div className="grid gap-x-8 gap-y-5 @min-[460px]:grid-cols-2">
              {CHARTS.map((chart) => (
                <SmallChart key={chart.name} projectId={project.id} chart={chart} board={board} />
              ))}
            </div>
            <ul className="-mx-2 mt-3 grid grid-cols-1 gap-x-4 @min-[300px]:grid-cols-2 @min-[680px]:grid-cols-4">
              {PROBLEMS.map(({ id, name }) => {
                const images = issues.find((issue) => issue.id === id)?.images ?? 0;
                const row = (
                  <>
                    <span className="truncate">{name}</span>
                    <span className="type-figure ml-auto">{images.toLocaleString()}</span>
                  </>
                );
                const look = 'flex h-8 items-center gap-2 rounded-xs px-2 text-sm';
                return (
                  <li key={id} className="min-w-0">
                    {images > 0 ? (
                      <Link {...explorePlace(project.id, { issues: [id] })} aria-label={`${name}: ${plural(images, 'image')}. Show in Explore`} className={`${look} text-gray-900 hover:bg-band focus-visible:-outline-offset-2`}>
                        {row}
                      </Link>
                    ) : (
                      <span className={`${look} text-gray-600`}>{row}</span>
                    )}
                  </li>
                );
              })}
            </ul>
            <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600">
              <span className="flex items-center gap-1.5">
                <span aria-hidden="true" className="chart-zone size-2.5 border border-rule" />
                counts as a problem
              </span>
              {check.measured < check.images && (
                <span>
                  {check.measured.toLocaleString()} of {plural(check.images, 'image')} checked
                </span>
              )}
            </p>
          </>
        );
      }}
    </Figure>
  );
}

export function TagsPanel({ project }: PanelProps) {
  return (
    <Figure query={useImages(project.id)} what="the tags" height="h-[126px]">
      {(board) => {
        const tags = board.tags.filter(({ images }) => images > 0).sort((one, other) => other.images - one.images);
        if (board.total === 0) return <NoImages project={project} />;
        if (tags.length === 0) return <Nothing title="No image has a tag yet" action={<Link {...explorePlace(project.id)} className="hover:underline">Choose images in Explore</Link>}>With tags, images that belong together can be found again.</Nothing>;
        return (
          <>
            <h3 className={FINDING}>{tagFinding(tags, board.total)}</h3>
            <BarRows projectId={project.id} noun="tag" rows={tags.map(({ id, name, color, images }) => ({ id, name, color: color ?? null, count: images, say: `${plural(images, 'image')} with the tag ${name}`, filters: { tag_ids: [id] } }))} />
          </>
        );
      }}
    </Figure>
  );
}

export const TagsEnd = ({ project }: PanelProps) => (
  <End project={project}>
    <Link {...explorePlace(project.id)} className="hover:underline">
      Show in Explore
    </Link>
  </End>
);

const MOST_SIZES = 5;

export function SizesPanel({ project }: PanelProps) {
  return (
    <Figure query={useImages(project.id)} what="the sizes of the images" height="h-[186px]">
      {(board) => {
        const { sizes, others } = imageSizes(board.sizes, MOST_SIZES);
        const unknown = board.total - board.sizes.total;
        if (board.total === 0) return <NoImages project={project} />;
        if (sizes.length === 0) return <Nothing title="No image has a known size" />;
        return (
          <>
            <h3 className={FINDING}>{sizeFinding(sizes, board.sizes.total)}</h3>
            <BarRows
              projectId={project.id}
              rows={[
                ...sizes.map((size) => ({
                  id: sizeName(size),
                  name: sizeName(size),
                  count: size.images,
                  say: `${plural(size.images, 'image')} of ${sizeName(size)} px`,
                  filters: { width_min: size.width, width_max: size.width, height_min: size.height, height_max: size.height },
                })),
                ...(others > 0 ? [{ id: 'others', name: 'Other sizes', count: others, say: `${plural(others, 'image')} of another size` }] : []),
              ]}
            />
            {unknown > 0 && <p className="mt-2 text-xs text-gray-600">{plural(unknown, 'image')} of unknown size left out.</p>}
          </>
        );
      }}
    </Figure>
  );
}
