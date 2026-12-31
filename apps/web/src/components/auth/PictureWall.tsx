import { cn } from '@/lib/utils';

interface Tile {
  /** The name of the picture in `public/sign-in`. */
  picture: string;
  /** Its share of the row. */
  width: number;
  /** The part that stays in sight when it is cut, from 0 to 1. */
  at?: [x: number, y: number];
  zoom?: number;
  isOutlined?: boolean;
}

/** Every row starts and ends a little outside the wall, so that the edges of the pictures do not line up. */
const ROWS: { className: string; tiles: Tile[] }[] = [
  {
    className: '-ml-2.5 -mr-2.5',
    tiles: [
      { picture: 'shelf', width: 238, at: [0.23, 0.07], zoom: 1.3, isOutlined: true },
      { picture: 'cars', width: 330, at: [0, 1], zoom: 1.05, isOutlined: true },
      { picture: 'cells', width: 254, zoom: 1.3, isOutlined: true },
    ],
  },
  {
    className: '-ml-1 -mr-2',
    tiles: [
      { picture: 'elephants', width: 300 },
      { picture: 'bus', width: 270 },
      { picture: 'cat', width: 244 },
    ],
  },
  {
    className: '-ml-1.5 -mr-1.5',
    tiles: [
      { picture: 'birds', width: 336, zoom: 1.05, isOutlined: true },
      { picture: 'cars', width: 238, at: [0.93, 0.5], zoom: 1.7, isOutlined: true },
      { picture: 'shelf', width: 240, at: [0.89, 0.74], zoom: 1.7, isOutlined: true },
    ],
  },
  {
    className: '-ml-3.5 -mr-3.5',
    tiles: [
      { picture: 'lake', width: 300 },
      { picture: 'birds', width: 280 },
      { picture: 'ship', width: 250 },
    ],
  },
];

/** The pictures beside the sign-in form, for decoration. A small screen neither shows nor loads them. */
export function PictureWall() {
  return (
    <div aria-hidden="true" className="sticky top-0 hidden h-dvh w-[56.67%] flex-none select-none flex-col gap-[7px] overflow-hidden lg:flex">
      {ROWS.map(({ className, tiles }) => (
        <div key={tiles[0].picture} className={cn('flex min-h-[200px] flex-1 gap-[7px]', className)}>
          {tiles.map((tile) => (
            <Picture key={tile.picture} {...tile} />
          ))}
        </div>
      ))}
    </div>
  );
}

function Picture({ picture, width, at: [x, y] = [0.5, 0.5], zoom = 1, isOutlined }: Tile) {
  const layers = isOutlined ? [`${picture}.webp`, `${picture}-outlines.svg`] : [`${picture}.webp`];
  return (
    <div className="relative overflow-hidden rounded-xs bg-gray-200 ring-1 ring-gray-200" style={{ flex: `${width} 1 0%` }}>
      {layers.map((file) => (
        <img
          key={file}
          src={`/sign-in/${file}`}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          className="absolute max-w-none object-cover"
          style={{
            width: `${zoom * 100}%`,
            height: `${zoom * 100}%`,
            left: `${(1 - zoom) * x * 100}%`,
            top: `${(1 - zoom) * y * 100}%`,
            objectPosition: `${x * 100}% ${y * 100}%`,
          }}
        />
      ))}
    </div>
  );
}
