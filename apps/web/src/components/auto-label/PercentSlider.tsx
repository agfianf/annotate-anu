interface PercentSliderProps {
  labelledBy: string
  from: number
  value: number
  onChange: (percent: number) => void
}

/** The slider of the suggestions without its bars. */
export function PercentSlider({ labelledBy, from, value, onChange }: PercentSliderProps) {
  const place = `${((value - from) / (100 - from)) * 100}%`
  return (
    <div className="flex items-center gap-3.5">
      <div className="group relative mx-2 h-5 flex-1">
        <div className="absolute -inset-x-2 top-2 h-1 rounded-full bg-gray-200" />
        <div className="absolute -left-2 top-2 h-1 rounded-full bg-brand-600 dark:bg-[#6d8eff]" style={{ width: `calc(${place} + 8px)` }} />
        <div className="absolute top-0.5 -ml-2 size-4 rounded-full border-2 border-brand-600! bg-[#ffffff] shadow group-has-[:focus-visible]:ring-2 group-has-[:focus-visible]:ring-brand-500 group-has-[:focus-visible]:ring-offset-1 dark:border-[#6d8eff]!" style={{ left: place }} />
        <input
          type="range" min={from} max={100} value={value} onChange={(event) => onChange(+event.target.value)} aria-labelledby={labelledBy} aria-valuetext={`${value}%`}
          className="absolute -inset-x-2 top-0 m-0 h-5 w-[calc(100%+16px)] cursor-pointer opacity-0"
        />
      </div>
      <output className="w-10 text-right text-sm font-semibold tabular-nums text-gray-900">{value}%</output>
    </div>
  )
}
