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
  const display =
    decimals !== undefined ? value.toFixed(decimals) : Number.isInteger(step) ? String(value) : value.toFixed(2);

  return (
    <div className={disabled ? 'opacity-45 pointer-events-none' : ''}>
      <div className="mb-1 flex items-center justify-between text-xs">
        <span className="text-zinc-300">{label}</span>
        <span className="font-mono text-zinc-400">
          {display}
          {suffix}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="h-1.5 w-full cursor-pointer appearance-none rounded bg-zinc-800"
      />
    </div>
  );
}
