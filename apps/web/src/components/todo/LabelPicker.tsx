import { useState } from "react";
import { Plus, Tag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { labelNameKey, type Label } from "@linday/shared";
import { commandsFn, createLabelFn, labelsAtom, rejectionReason } from "@/atoms/data";

const PRESET_COLORS = [
  "#ef4444", "#f97316", "#eab308", "#22c55e",
  "#06b6d4", "#3b82f6", "#8b5cf6", "#ec4899",
];

interface LabelPickerProps {
  taskId: string;
  currentLabels: ReadonlyArray<Label>;
}

export function LabelPicker({ taskId, currentLabels }: LabelPickerProps) {
  const allLabels = AsyncResult.getOrElse(useAtomValue(labelsAtom), () => []);
  const runCommands = useAtomSet(commandsFn, { mode: "promise" });
  const createLabelRow = useAtomSet(createLabelFn, { mode: "promise" });
  const [newLabelName, setNewLabelName] = useState("");
  const [newLabelColor, setNewLabelColor] = useState(PRESET_COLORS[5]!);

  const assignedIds = new Set(currentLabels.map((l) => l.id));
  const setLabels = (labelIds: ReadonlyArray<string>) =>
    runCommands([{ _tag: "SetLabels", taskId, labelIds: [...labelIds] }]);

  const toggleLabel = async (labelId: string) => {
    await setLabels(
      assignedIds.has(labelId) ? [...assignedIds].filter((id) => id !== labelId) : [...assignedIds, labelId],
    );
  };

  const createLabel = async () => {
    const name = newLabelName.trim();
    if (!name) return;
    // A label with that name already exists: assign it instead.
    const labelId = await createLabelRow({ name, color: newLabelColor }).catch((error: unknown) => {
      const existing = allLabels.find((label) => label.nameKey === labelNameKey(name));
      if (rejectionReason(error) === "LabelExists" && existing) return existing.id;
      throw error;
    });
    await setLabels([...assignedIds, labelId]);
    setNewLabelName("");
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="h-auto justify-start gap-2 px-2 py-1.5 font-normal">
          <Tag className="h-3.5 w-3.5" />
          {currentLabels.length > 0
            ? `${currentLabels.length} label${currentLabels.length > 1 ? "s" : ""}`
            : "Add label"}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-2">
        {/* Existing labels */}
        <div className="flex flex-col gap-0.5">
          {allLabels.map((label) => (
            <button
              key={label.id}
              onClick={() => toggleLabel(label.id)}
              className="flex items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-accent"
            >
              <span
                className="inline-block h-3 w-3 shrink-0 rounded-sm border"
                style={{
                  backgroundColor: assignedIds.has(label.id) ? label.color : "transparent",
                  borderColor: label.color,
                }}
              />
              <span className="flex-1 text-left">{label.name}</span>
            </button>
          ))}
        </div>

        {allLabels.length > 0 && <Separator className="my-2" />}

        {/* Create new label */}
        <div className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <Input
              value={newLabelName}
              onChange={(e) => setNewLabelName(e.target.value)}
              placeholder="New label..."
              className="h-7 text-xs"
              onKeyDown={(e) => {
                if (e.key === "Enter") createLabel();
              }}
            />
            <Button size="sm" variant="ghost" className="h-7 w-7 shrink-0 p-0" onClick={createLabel}>
              <Plus className="h-3.5 w-3.5" />
            </Button>
          </div>
          <div className="flex gap-1">
            {PRESET_COLORS.map((color) => (
              <button
                key={color}
                onClick={() => setNewLabelColor(color)}
                className="h-5 w-5 rounded-full border-2 transition-transform hover:scale-110"
                style={{
                  backgroundColor: color,
                  borderColor: newLabelColor === color ? "white" : "transparent",
                }}
              />
            ))}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
