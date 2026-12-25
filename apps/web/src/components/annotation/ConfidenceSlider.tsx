import { useId } from 'react'
import { BAR_PERCENT, confidenceBars } from '@/lib/suggestions'

interface ConfidenceSliderProps {
  /** How many suggestions there are for every whole percent of confidence. */
  byPercent: readonly number[]
  percent: number
  onChange: (percent: number) => void
  /** Of the bars, in pixels. */
  height: number
  isLarge?: boolean
}

/** From which confidence up suggestions are accepted, with bars that show how many there are on either side. */
export function ConfidenceSlider({ byPercent, percent, onChange, height, isLarge = false }: ConfidenceSliderProps) {
  const id = useId()
  const { from, bars } = confidenceBars(byPercent)
  const highest = Math.max(1, ...bars)
  const value = Math.max(from, percent)
  const place = `${(value - from) / (100 - from) * 100}%`
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <label htmlFor={id}>Accept from this confidence up</label>
        <output htmlFor={id} className={`font-semibold tabular-nums text-gray-900 ${isLarge ? 'text-xl' : 'text-sm'}`}>{value}%</output>
      </div>
      <div aria-hidden className="flex items-end gap-[3px]" style={{ height }}>
        {bars.map((count, i) => {
          const isAccepted = from + i * BAR_PERCENT >= value
          return <div key={i} className={`flex-1 rounded-t-[2px] ${isAccepted ? 'bg-brand-600 dark:bg-[#6d8eff]' : 'bg-gray-300'}`} style={{ height: count > 0 ? Math.max(2, Math.round(count / highest * height)) : 1 }} />
        })}
      </div>
      {/* The slider reaches half a handle beyond the bars, so that the handle stands exactly between two of them */}
      <div className="group relative -mt-1.5 h-4">
        <div className="absolute inset-x-0 top-1.5 h-1 rounded-full bg-gray-200" />
        <div className="absolute right-0 top-1.5 h-1 rounded-full bg-brand-600 dark:bg-[#6d8eff]" style={{ left: place }} />
        <div className="absolute top-0 -ml-2 h-4 w-4 rounded-full border-2 border-brand-600! bg-[#ffffff] shadow group-has-[:focus-visible]:ring-2 group-has-[:focus-visible]:ring-brand-500 group-has-[:focus-visible]:ring-offset-1 dark:border-[#6d8eff]!" style={{ left: place }} />
        <input
          id={id} type="range" min={from} max={100} value={value} onChange={event => onChange(+event.target.value)} aria-valuetext={`${value}%`}
          className="absolute -inset-x-2 top-0 m-0 h-4 w-[calc(100%+16px)] cursor-pointer opacity-0"
        />
      </div>
      {isLarge && <div aria-hidden className="mt-1 flex justify-between text-xs text-gray-600"><span>{from}%</span><span>100%</span></div>}
    </div>
  )
}
