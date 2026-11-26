"use client";

import { useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import {
  RESOURCE_KINDS,
  RESOURCE_KIND_META,
  type ResourceKind,
} from "@/lib/data/types";
import { DocTypeBadge } from "@/components/ui/DocTypeBadge";
import { cn } from "@/lib/utils/cn";

// Frictionless task creation: the "+ Tarea" affordance turns into a text field
// in place. Type a name, press Enter to add it (the field stays open so you can
// keep adding), Escape or clicking away closes it. No modal, no round-trip.
// With `withTools`, app marks sit next to the field: pick Word / PowerPoint /
// GitHub before Enter and the task is born linked to that tool (the pick
// sticks for the next ones, so a run of "memoria" tasks is one click).

interface InlineAddTaskProps {
  onAdd: (title: string, tool: ResourceKind | null) => void;
  /** Classes for the collapsed trigger — matches the surrounding surface. */
  triggerClassName: string;
  /** Classes for the expanded input — echo the trigger's shape. */
  inputClassName: string;
  /** Trigger label; omit for an icon-only trigger. */
  label?: string;
  ariaLabel?: string;
  placeholder?: string;
  /** Show the tool marks next to the field. */
  withTools?: boolean;
}

export function InlineAddTask({
  onAdd,
  triggerClassName,
  inputClassName,
  label,
  ariaLabel,
  placeholder = "Nombre de la tarea…",
  withTools = false,
}: InlineAddTaskProps) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [tool, setTool] = useState<ResourceKind | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  const commit = () => {
    const title = value.trim();
    if (title) onAdd(title, tool);
    setValue("");
  };

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        aria-label={ariaLabel ?? label ?? "Añadir tarea"}
        className={triggerClassName}
      >
        <Plus className={label ? "h-3.5 w-3.5" : "h-4 w-4"} />
        {label}
      </button>
    );
  }

  const input = (
    <input
      ref={inputRef}
      // Belt and braces with the focus effect: the field must be ready to
      // type the instant it appears — click "+", write, Enter.
      autoFocus
      value={value}
      onChange={(event) => setValue(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
          // Stay open (and focused) so several tasks can be added in a row.
        } else if (event.key === "Escape") {
          event.preventDefault();
          setValue("");
          setEditing(false);
        }
      }}
      onBlur={() => {
        commit();
        setEditing(false);
      }}
      placeholder={placeholder}
      aria-label={ariaLabel ?? "Nombre de la tarea"}
      className={inputClassName}
    />
  );

  if (!withTools) return input;

  return (
    <span className="inline-flex items-center gap-1.5 animate-pop-in">
      {input}
      <span
        role="radiogroup"
        aria-label="Herramienta de la tarea"
        className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface p-0.5"
      >
        {RESOURCE_KINDS.map((kind) => {
          const active = tool === kind;
          return (
            <button
              key={kind}
              type="button"
              role="radio"
              aria-checked={active}
              title={`Se hace en ${RESOURCE_KIND_META[kind].app}`}
              // Keep the field focused: a blur would commit and close it.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setTool(active ? null : kind)}
              className={cn(
                "grid h-6 w-6 place-items-center rounded-md transition-all duration-200 ease-[var(--ease-spring)]",
                active
                  ? "scale-110 bg-surface-2 ring-2 ring-accent/50"
                  : "opacity-45 grayscale hover:opacity-100 hover:grayscale-0",
              )}
            >
              <DocTypeBadge
                docType={RESOURCE_KIND_META[kind].docType}
                scale={0.9}
              />
            </button>
          );
        })}
      </span>
    </span>
  );
}
