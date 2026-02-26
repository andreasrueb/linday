import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatEstimate } from "@/lib/format";

const ESTIMATE_OPTIONS: { label: string; value: number | null }[] = [
  { label: "None", value: null },
  { label: "5m", value: 5 },
  { label: "30m", value: 30 },
  { label: "1h", value: 60 },
  { label: "2h", value: 120 },
  { label: "4h", value: 240 },
  { label: "1d", value: 480 },
];

interface EstimatePickerProps {
  value: number | null;
  onChange: (minutes: number | null) => void;
}

export function EstimatePicker({ value, onChange }: EstimatePickerProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="h-auto justify-start px-2 py-1.5 font-normal">
          {formatEstimate(value)}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {ESTIMATE_OPTIONS.map((option) => (
          <DropdownMenuItem
            key={option.label}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
