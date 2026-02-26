import { useState, type KeyboardEvent } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Plus } from "lucide-react";

interface AddTodoInputProps {
  onAdd: (title: string) => void;
}

export function AddTodoInput({ onAdd }: AddTodoInputProps) {
  const [value, setValue] = useState("");

  const submit = () => {
    const title = value.trim();
    if (title) {
      onAdd(title);
      setValue("");
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
    }
  };

  const handleBlur = () => {
    submit();
  };

  return (
    <div className="flex items-center gap-1">
      <Input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
        placeholder="Add todo..."
        className="h-8 text-sm"
      />
      <Button
        variant="ghost"
        size="icon"
        className="h-8 w-8 shrink-0"
        onClick={submit}
      >
        <Plus className="h-4 w-4" />
      </Button>
    </div>
  );
}
