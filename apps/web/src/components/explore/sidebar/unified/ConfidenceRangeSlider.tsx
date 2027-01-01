import { useState, useRef, useCallback, useEffect } from 'react';
import { cn } from '@/lib/utils';

interface ConfidenceRangeSliderProps {
  min: number;  // 0-100
  max: number;  // 0-100
  onChange: (min: number, max: number) => void;
  disabled?: boolean;
}

/** One slider with two knobs, in percent. */
export function ConfidenceRangeSlider({
  min,
  max,
  onChange,
  disabled = false,
}: ConfidenceRangeSliderProps) {
  const [localMin, setLocalMin] = useState(min);
  const [localMax, setLocalMax] = useState(max);
  const [activeThumb, setActiveThumb] = useState<'min' | 'max' | null>(null);
  const [hoverThumb, setHoverThumb] = useState<'min' | 'max' | null>(null);
  const sliderRef = useRef<HTMLDivElement>(null);

  // Take over new values from outside, during render so the old ones are never drawn.
  const [given, setGiven] = useState({ min, max });
  if (given.min !== min || given.max !== max) {
    setGiven({ min, max });
    setLocalMin(min);
    setLocalMax(max);
  }

  const commitChange = useCallback(() => {
    if (localMin !== min || localMax !== max) {
      onChange(localMin, localMax);
    }
  }, [localMin, localMax, min, max, onChange]);

  const handleMouseDown = (thumb: 'min' | 'max') => (e: React.MouseEvent) => {
    if (disabled) return;
    e.preventDefault();
    setActiveThumb(thumb);
  };

  const handleMouseMove = useCallback(
    (e: MouseEvent) => {
      if (!activeThumb || !sliderRef.current) return;

      const rect = sliderRef.current.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const percentage = Math.max(0, Math.min(100, (x / rect.width) * 100));

      if (activeThumb === 'min') {
        setLocalMin(Math.min(percentage, localMax - 1));
      } else {
        setLocalMax(Math.max(percentage, localMin + 1));
      }
    },
    [activeThumb, localMin, localMax]
  );

  const handleMouseUp = useCallback(() => {
    if (activeThumb) {
      commitChange();
      setActiveThumb(null);
    }
  }, [activeThumb, commitChange]);

  // Global mouse listeners for dragging
  useEffect(() => {
    if (activeThumb) {
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
      return () => {
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', handleMouseUp);
      };
    }
  }, [activeThumb, handleMouseMove, handleMouseUp]);

  // Keys and touch have no release to wait for: a pause ends the change, so that holding a key asks the server once.
  useEffect(() => {
    if (activeThumb || (localMin === min && localMax === max)) return;
    const timer = setTimeout(commitChange, 300);
    return () => clearTimeout(timer);
  }, [activeThumb, localMin, localMax, min, max, commitChange]);

  // Handle hover detection
  const handleSliderMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (activeThumb || disabled) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const percentage = (x / rect.width) * 100;

    const distToMin = Math.abs(percentage - localMin);
    const distToMax = Math.abs(percentage - localMax);

    setHoverThumb(distToMin < distToMax ? 'min' : 'max');
  };

  const handleSliderMouseLeave = () => {
    setHoverThumb(null);
  };

  const getThumbZIndex = (thumb: 'min' | 'max') => {
    if (activeThumb === thumb) return 20;
    if (activeThumb && activeThumb !== thumb) return 10;
    if (hoverThumb === thumb) return 15;
    return 10;
  };

  const knob = (thumb: 'min' | 'max', value: number) => (
    <div
      className={cn('absolute top-1/2 size-3 -translate-y-1/2 rounded-full border-2 border-brand-500 bg-knob transition-transform', !disabled && 'hover:scale-110', activeThumb === thumb && 'scale-110')}
      style={{ left: `calc(${value}% - 6px)`, zIndex: getThumbZIndex(thumb) }}
      onMouseDown={handleMouseDown(thumb)}
    />
  );

  return (
    <div className="flex w-full flex-col gap-1">
      <div className="type-figure flex justify-between text-gray-600">
        <span>{Math.round(localMin)}%</span>
        <span>{Math.round(localMax)}%</span>
      </div>

      <div
        ref={sliderRef}
        className={cn('relative h-3 rounded-xs outline-offset-4 outline-brand-600 has-[:focus-visible]:outline-2', disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer')}
        onMouseMove={handleSliderMouseMove}
        onMouseLeave={handleSliderMouseLeave}
      >
        <div className="absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 bg-track" />
        <div className="absolute top-1/2 h-[3px] -translate-y-1/2 bg-brand-500" style={{ left: `${localMin}%`, right: `${100 - localMax}%` }} />
        {knob('min', localMin)}
        {knob('max', localMax)}

        {/* Invisible range inputs for accessibility */}
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={localMin}
          onChange={(e) => {
            const value = parseInt(e.target.value);
            setLocalMin(Math.min(value, localMax - 1));
          }}
          disabled={disabled}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          style={{ zIndex: getThumbZIndex('min') }}
          aria-label="Minimum confidence"
        />
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={localMax}
          onChange={(e) => {
            const value = parseInt(e.target.value);
            setLocalMax(Math.max(value, localMin + 1));
          }}
          disabled={disabled}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          style={{ zIndex: getThumbZIndex('max') }}
          aria-label="Maximum confidence"
        />
      </div>
    </div>
  );
}
