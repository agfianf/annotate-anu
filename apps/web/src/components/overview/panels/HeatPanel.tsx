/** Where on the images the objects are. */

import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { percentOf, regionFilter, shade, strengthOf, sum, type Area } from '@/components/analytics/boards/board-logic';
import { Heatmap } from '@/components/analytics/boards/Heatmap';
import { annotationBoardQuery } from '@/lib/board-queries';
import { plural } from '@/lib/format';
import { objectsHeat, placeFinding } from '@/lib/overview-figures';
import type { AnnotationBoardData, Heat } from '@/types/explore-boards';
import type { PanelProps } from '../panel';
import { explorePlace } from './explore-places';
import { Figure, Nothing } from './figure-parts';

const COLOR = 'var(--chart-box)';

const inArea = ({ cells, columns }: Heat, { left, top, right, bottom }: Area) => sum(cells.filter((_, cell) => cell % columns >= left && cell % columns <= right && Math.floor(cell / columns) >= top && Math.floor(cell / columns) <= bottom));

function Map({ projectId, board }: { projectId: number; board: AnnotationBoardData }) {
  const navigate = useNavigate();
  const heat = objectsHeat(board);
  const { columns, rows, cells } = heat;
  const most = Math.max(...cells);
  /** Explore asks for a place of boxes or of polygons, so it is the kind that there is more of. */
  const kindIn = (area: Area) => (inArea(board.polygon_heat, area) > inArea(board.box_heat, area) ? 'polygon' : 'box');
  const describe = (area: Area) => {
    const { left, top, right, bottom } = area;
    const isOne = left === right && top === bottom;
    return isOne
      ? `${plural(cells[top * columns + left], 'object')} here`
      : `Images with a ${kindIn(area)} in this area, ${percentOf(left, columns)} to ${percentOf(right + 1, columns)} from the left and ${percentOf(top, rows)} to ${percentOf(bottom + 1, rows)} from the top`;
  };
  return (
    <div className="@min-[900px]:grid @min-[900px]:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] @min-[900px]:gap-x-12">
      <h3 className="type-finding mb-4 text-gray-900">{placeFinding(heat)}</h3>
      <div>
        <Heatmap
          label="Where objects are"
          columns={columns}
          rows={rows}
          cells={cells}
          color={COLOR}
          className="h-60"
          chosen={null}
          describe={describe}
          onChoose={(area) => area && void navigate(explorePlace(projectId, { [`${kindIn(area)}_region`]: regionFilter(area) }))}
        />
        <p className="mt-2 flex items-center gap-2 text-xs text-gray-600">
          none
          <span aria-hidden="true" className="flex">
            {[0, 0.25, 0.5, 0.75, 1].map((part) => (
              <span key={part} className="h-2.5 w-5" style={{ background: shade(COLOR, strengthOf(part, 1)) }} />
            ))}
          </span>
          up to {plural(most, 'object')} over one place
        </p>
      </div>
    </div>
  );
}

export function HeatPanel({ project }: PanelProps) {
  const query = useQuery(annotationBoardQuery(String(project.id), {}));
  return (
    <Figure query={query} what="where the objects are" height="h-[264px]">
      {(board) => (board.boxes + board.polygons === 0 ? <Nothing title="Nothing is annotated yet">Once there are boxes or polygons, this lays all images over each other and shows where they are.</Nothing> : <Map projectId={project.id} board={board} />)}
    </Figure>
  );
}
