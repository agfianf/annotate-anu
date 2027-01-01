import { useMemo } from 'react';
import { plural } from '@/lib/format';
import type { ImageBars, NamedCount } from '@/types/explore-boards';
import { isChosen, leftOut, percentOf, sum } from '../board-logic';
import { Histogram, type ChartWords } from '../Histogram';
import { fileMeasure, PIXELS, roughly, SCORE, withUnit } from '../range-logic';
import { Tile } from '../Tile';
import { CountTile } from './CountTile';
import { chosenImages, type PartProps } from './parts';
import { SizeTile } from './SizeTile';

const third = '@min-[560px]:col-span-3 @min-[1080px]:col-span-4';
const half = '@min-[560px]:col-span-3 @min-[1080px]:col-span-6';

const WIDTH: ChartWords = { title: 'Width', measure: PIXELS };
const HEIGHT: ChartWords = { title: 'Height', measure: PIXELS };
const ASPECT: ChartWords = { title: 'Aspect ratio', info: 'Width divided by height: 1 is square, 1.5 is a photo of 3:2. You can type 3:2 as well.', measure: SCORE, only: [1, 1.5, 0.5, 2, 0.75], words: ['tall', 'wide'] };

/** What an image is as a file. It needs no check, so it is always there. */
export function FileGroup({ board, all, isFiltered, filters, onFilterUpdate }: PartProps & { isFiltered: boolean }) {
  const { bars } = board;
  const largest = all.bars.file_size.edges.at(-1)!;
  const fileSize = useMemo((): ChartWords => ({ title: 'File size', measure: fileMeasure(largest), isOpen: true }), [largest]);
  const shared = { filters, onFilterUpdate };

  const chart = (name: ImageBars, words: ChartWords, finding: (median: number) => string) => {
    const { median } = bars[name];
    const hasChoice = isChosen(name, filters);
    return (
      <Tile
        title={words.title}
        info={words.info}
        finding={hasChoice ? chosenImages(board) : median === null ? `No image has a known ${words.title.toLowerCase()}` : finding(median)}
        end={!hasChoice && median !== null && name === 'aspect_ratio' && `median ${roughly(median, SCORE)}`}
        missing={hasChoice ? undefined : leftOut(board.total, sum(bars[name].counts), ['image', 'images'], 'of unknown size')}
        className={third}
      >
        <Histogram name={name} words={words} bars={bars[name]} all={all.bars[name]} {...shared} />
      </Tile>
    );
  };
  /** "97% are JPEG", or the name alone when it is the only one. */
  const mostly = (items: NamedCount[], what: string) => (most: string | undefined, images: number) => (!most ? `No image with a known ${what}` : images === sum(items.map((item) => item.images)) ? `All are ${most}` : `${percentOf(images, sum(items.map((item) => item.images)))} are ${most}`);
  const waiting = board.channels_waiting;

  return (
    <>
      {chart('width', WIDTH, (median) => `Half are ${withUnit(median, PIXELS)} or wider`)}
      {chart('height', HEIGHT, (median) => `Half are ${withUnit(median, PIXELS)} or taller`)}
      {chart('file_size', fileSize, (median) => `Half are ${roughly(median, fileMeasure(median))} or larger`)}
      {chart('aspect_ratio', ASPECT, () => `${percentOf(board.landscape, sum(bars.aspect_ratio.counts))} are wider than tall`)}
      <SizeTile board={board} all={all} isFiltered={isFiltered} className="@min-[560px]:col-span-6 @min-[1080px]:col-span-8" {...shared} />
      <CountTile
        title="Channels"
        info="The colors a file keeps for each pixel. Grayscale has one, RGB three, and a fourth says how transparent a pixel is."
        items={board.channels}
        all={all.channels}
        finding={(most, images) => (filters.channels?.length ? chosenImages(board) : waiting > 0 ? `Still to be read from ${plural(waiting, 'file')}` : mostly(board.channels, 'number of channels')(most, images))}
        chosen={filters.channels}
        onChoose={(channels) => onFilterUpdate({ channels })}
        className={half}
      />
      <CountTile
        title="Format"
        items={board.formats}
        all={all.formats}
        finding={(most, images) => (filters.formats?.length ? chosenImages(board) : mostly(board.formats, 'format')(most, images))}
        chosen={filters.formats}
        onChoose={(formats) => onFilterUpdate({ formats })}
        className={half}
      />
    </>
  );
}
