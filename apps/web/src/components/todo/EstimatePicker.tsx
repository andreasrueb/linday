import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useEstimateOptions, useWorkdayMinutes } from "@/atoms/schedule";
import { formatEstimate } from "@/lib/format";

interface EstimatePickerProps {
  value: number | null;
  onChange: (minutes: number | null) => void;
}

export function EstimatePicker({ value, onChange }: EstimatePickerProps) {
  const options = useEstimateOptions();
  const workdayMinutes = useWorkdayMinutes();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="h-auto justify-start px-2 py-1.5 font-normal">
          {formatEstimate(value, workdayMinutes)}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {options.map((option) => (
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
