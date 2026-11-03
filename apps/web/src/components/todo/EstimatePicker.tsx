import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatEstimate } from "@/lib/format";
import { ESTIMATE_OPTIONS } from "@/lib/estimates";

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
