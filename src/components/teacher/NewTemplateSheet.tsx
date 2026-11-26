"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { ArrowRight, Check, Plus, Sparkles } from "lucide-react";
import { Dialog } from "@/components/ui/Dialog";
import { DateField } from "@/components/ui/DateField";
import { DocTypeBadge } from "@/components/ui/DocTypeBadge";
import { createTeacherTemplate } from "@/lib/data/cloud/template-actions";
import { callCloud } from "@/lib/data/cloud/call";
import { PRESETS, type PresetKey } from "@/lib/data/presets";
import { RESOURCE_KIND_META } from "@/lib/data/types";
import { addDaysISO, todayISO } from "@/lib/utils/dates";
import { cn } from "@/lib/utils/cn";

// "Nueva plantilla" as ONE sheet: name it, give it a window, pick a starting
// point. The preset lays down tools, blocks with their entregas and dated
// milestones, and tool-linked tasks — the teacher lands in an editor that
// already looks like an assignment, and only has to adjust.

const LENGTHS = [
  { label: "4 semanas", days: 28 },
  { label: "8 semanas", days: 56 },
  { label: "Cuatrimestre", days: 105 },
];

export function NewTemplateSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      overline="Nueva plantilla"
      title="Monta el trabajo en un minuto"
      className="max-w-2xl"
    >
      {open && <SheetBody />}
    </Dialog>
  );
}

function SheetBody() {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [startDate, setStartDate] = useState<string | null>(todayISO());
  const [dueDate, setDueDate] = useState<string | null>(
    addDaysISO(todayISO(), 56),
  );
  const [preset, setPreset] = useState<PresetKey>("memoria");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCreate = async () => {
    if (creating) return;
    setCreating(true);
    setError(null);
    const result = await callCloud(() =>
      createTeacherTemplate({ title: title.trim(), startDate, dueDate, preset }),
    );
    if (!result.ok) {
      setError(result.error);
      setCreating(false);
      return;
    }
    router.push(`/profesor/plantilla/${result.templateId}?nueva=1`);
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void handleCreate();
      }}
      className="flex flex-col gap-6"
    >
      <label className="flex flex-col gap-1.5">
        <span className="type-overline">¿Cómo se llama el trabajo?</span>
        <input
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Trabajo en grupo — Ingeniería del Software"
          maxLength={200}
          className="type-display h-12 rounded-xl border border-line bg-surface px-3.5 text-xl text-ink outline-none transition-[border-color,box-shadow] placeholder:text-muted-2 focus:border-accent focus:shadow-[0_0_0_4px_var(--color-accent-soft)]"
        />
      </label>

      <div className="flex flex-col gap-2">
        <span className="type-overline">¿Cuándo?</span>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted">
          Del
          <DateField
            value={startDate}
            onChange={setStartDate}
            ariaLabel="Inicio del trabajo"
            className="h-9"
          />
          al
          <DateField
            value={dueDate}
            onChange={setDueDate}
            ariaLabel="Entrega final"
            className="h-9"
          />
          <span className="flex flex-wrap gap-1.5 sm:ml-2">
            {LENGTHS.map((length) => {
              const target = startDate ? addDaysISO(startDate, length.days) : null;
              const active = target !== null && target === dueDate;
              return (
                <button
                  key={length.label}
                  type="button"
                  disabled={!startDate}
                  onClick={() => target && setDueDate(target)}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                    active
                      ? "border-accent bg-accent-soft text-accent"
                      : "border-line text-muted hover:border-line-strong hover:text-ink",
                  )}
                >
                  {length.label}
                </button>
              );
            })}
          </span>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <span className="type-overline">Punto de partida</span>
        <div className="grid gap-2.5 sm:grid-cols-2">
          {PRESETS.map((p, i) => {
            const active = preset === p.key;
            return (
              <motion.button
                key={p.key}
                type="button"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.05 + i * 0.05, type: "spring", damping: 24, stiffness: 320 }}
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => setPreset(p.key)}
                aria-pressed={active}
                className={cn(
                  "group/preset relative flex flex-col overflow-hidden rounded-2xl border bg-surface text-left shadow-card transition-[border-color,box-shadow]",
                  active
                    ? "border-transparent shadow-raised ring-2 ring-accent"
                    : "border-line hover:border-line-strong hover:shadow-raised",
                )}
              >
                <span
                  aria-hidden
                  className="relative flex h-16 items-end gap-1.5 px-3.5 pb-2.5"
                  style={{ backgroundImage: p.art }}
                >
                  {/* Soft moving sheen over the gradient. */}
                  <span className="preset-sheen absolute inset-0" />
                  {p.tools.map((kind) => (
                    <DocTypeBadge
                      key={kind}
                      docType={RESOURCE_KIND_META[kind].docType}
                      scale={1.45}
                      className="relative ring-2 ring-white/60 transition-transform duration-300 ease-[var(--ease-spring)] group-hover/preset:-translate-y-0.5"
                    />
                  ))}
                  {p.tools.length === 0 && (
                    <span className="relative grid h-7 w-7 place-items-center rounded-lg border-2 border-dashed border-ink/20 text-ink/40 transition-transform duration-300 ease-[var(--ease-spring)] group-hover/preset:rotate-90">
                      <Plus className="h-4 w-4" />
                    </span>
                  )}
                  {active && (
                    <span className="absolute right-3 top-3 grid h-6 w-6 place-items-center rounded-full bg-white text-accent shadow-card">
                      <Check className="h-3.5 w-3.5" strokeWidth={3} />
                    </span>
                  )}
                </span>
                <span className="flex flex-col gap-0.5 px-3.5 py-3">
                  <span className="text-sm font-semibold text-ink">{p.title}</span>
                  <span className="text-xs leading-relaxed text-muted">{p.blurb}</span>
                </span>
              </motion.button>
            );
          })}
        </div>
      </div>

      {error && (
        <p className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
        <p className="max-w-sm text-xs leading-relaxed text-muted">
          Todo se puede cambiar después: tareas, bloques, fechas y entregas.
        </p>
        <button
          type="submit"
          disabled={creating}
          className="btn-gradient inline-flex h-11 items-center gap-2 rounded-xl px-5 text-sm font-semibold text-white shadow-raised transition-[transform,filter] hover:brightness-110 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-60"
        >
          {creating ? (
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
          ) : (
            <Sparkles className="h-4 w-4" />
          )}
          Crear plantilla
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </form>
  );
}
