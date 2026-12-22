import { Loader2, Save } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";

export type SaveState =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; message?: string }
  | { kind: "error"; message: string };

/** Submit button with the same states on every form: Save, Saving…, Saved or the error. */
export function SaveButton({
  state,
  children = "Save",
  disabled,
  ...props
}: ButtonProps & { state: SaveState }) {
  const saving = state.kind === "saving";
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        type="submit"
        className="gap-2"
        disabled={disabled || saving}
        {...props}
      >
        {saving ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        ) : (
          <Save className="h-4 w-4" aria-hidden />
        )}
        {saving ? "Saving…" : children}
      </Button>
      {state.kind === "saved" ? (
        <span role="status" className="text-sm font-medium text-emerald-800">
          {state.message ?? "Saved."}
        </span>
      ) : null}
      {state.kind === "error" ? (
        <span role="alert" className="text-sm font-medium text-red-700">
          {state.message}
        </span>
      ) : null}
    </div>
  );
}
