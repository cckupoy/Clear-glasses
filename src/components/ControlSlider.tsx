import { useId } from 'react';

interface ControlSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  decimals?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}

export function ControlSlider({
  label,
  value,
  min,
  max,
  step = 1,
  suffix = '',
  decimals,
  disabled = false,
  onChange,
}: ControlSliderProps) {
  const id = useId();
  const display =
    decimals !== undefined
      ? value.toFixed(decimals)
      : Number.isInteger(step)
        ? String(value)
        : value.toFixed(2);

  return (
    <div className={disabled ? 'opacity-45 pointer-events-none' : ''}>
      <div className="mb-1.5 flex items-center justify-between text-xs">
        <label htmlFor={id} className="text-slate-300">
          {label}
        </label>
        <span className="font-mono tabular-nums text-slate-400">
          {display}
          {suffix}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="h-1.5 w-full cursor-pointer appearance-none rounded bg-slate-800"
      />
    </div>
  );
}
