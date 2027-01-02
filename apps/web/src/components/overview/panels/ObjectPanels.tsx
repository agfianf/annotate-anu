/** How many objects an image has, who drew them, and which labels are together. */

import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { plural } from '@/lib/format';
import { overviewObjectsQuery } from '@/lib/overview-client';
import { barMarks, namedPairs, perImageFinding, rangeMark, rangeWords, sourceFinding, SOURCES } from '@/lib/overview-figures';
import type { PanelProps } from '../panel';
import { BarRows, Columns, End, Figure, Nothing } from './figure-parts';

const NO_OBJECTS = 'Nothing is annotated yet';
const FINDING = 'type-finding mb-4 text-gray-900 [overflow-wrap:anywhere]';
/** So many letters fit below the narrowest chart. */
const LETTERS = 36;

export function PerImagePanel({ project }: PanelProps) {
  const query = useQuery(overviewObjectsQuery(project.id));
  return (
    <Figure query={query} what="the objects on an image" height="h-[156px]">
      {({ per_image: bars }) =>
        bars.every(({ images }) => images === 0) ? (
          <Nothing title={NO_OBJECTS}>As soon as images have objects, this shows how many each of them has.</Nothing>
        ) : (
          <>
            <h3 className={FINDING}>{perImageFinding(bars)}</h3>
            <Columns
              projectId={project.id}
              label="Images by how many objects they have"
              size="large"
              ticks={barMarks(bars.map(rangeMark), LETTERS)}
              columns={bars.map(({ from, to, images }) => ({
                count: images,
                say: `${plural(images, 'image')} with ${rangeWords({ from, to })} ${from === 1 && to === 1 ? 'object' : 'objects'}`,
                // These are annotated images. One without objects can only be told from the others by asking for that too
                filters: { object_count_min: from || undefined, object_count_max: to ?? undefined, is_annotated: from === 0 ? true : undefined },
              }))}
            />
          </>
        )
      }
    </Figure>
  );
}

export function SourcePanel({ project }: PanelProps) {
  const query = useQuery(overviewObjectsQuery(project.id));
  return (
    <Figure query={query} what="where the objects came from" height="h-[95px]">
      {({ by_source: by }) => {
        if (SOURCES.every(({ id }) => by[id] === 0)) return <Nothing title={NO_OBJECTS}>This tells later how many objects people drew, a model drew, or came with an import.</Nothing>;
        return (
          <>
            <h3 className={FINDING}>{sourceFinding(by)}</h3>
            <BarRows projectId={project.id} rows={SOURCES.map(({ id, name, words }) => ({ id, name, count: by[id], say: `${plural(by[id], 'object')} ${by[id] === 1 ? 'was' : 'were'} ${words}` }))} />
          </>
        );
      }}
    </Figure>
  );
}

/** One acts on this by letting a model draw more, or less. */
export const SourceEnd = ({ project }: PanelProps) => (
  <End project={project}>
    <Link to="/dashboard/projects/$projectId" params={{ projectId: String(project.id) }} search={{ tab: 'auto-label' }} className="hover:underline">
      Auto-label
    </Link>
  </End>
);

export function PairsPanel({ project }: PanelProps) {
  const query = useQuery(overviewObjectsQuery(project.id));
  return (
    <Figure query={query} what="the labels seen together" height="h-[200px]">
      {(objects) => {
        const pairs = namedPairs(objects);
        if (pairs.length === 0) return <Nothing title={objects.labels.some((label) => label.objects > 0) ? 'No two labels are on the same image' : NO_OBJECTS}>A pair is an image that has an object of each of two labels.</Nothing>;
        return (
          <>
            <div className="mb-4">
              <h3 className="type-finding text-gray-900 [overflow-wrap:anywhere]">{pairs[0].images === pairs[1]?.images ? 'Several pairs of labels are together as often' : `${pairs[0].name} are together most often`}</h3>
              <p className="text-sm text-gray-600">Images with both labels.</p>
            </div>
            <BarRows
              projectId={project.id}
              limit={6}
              noun="pair"
              rows={pairs.map(({ id, labels, name, images }) => ({ id, name, count: images, say: `${plural(images, 'image')} with ${name}`, filters: { labels_together: labels } }))}
            />
          </>
        );
      }}
    </Figure>
  );
}
