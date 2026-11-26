"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import {
  ArrowLeft,
  CalendarClock,
  Check,
  Copy,
  Link2,
  PartyPopper,
  Plus,
  X,
} from "lucide-react";
import { useProject } from "@/lib/data/ProjectProvider";
import { useDashboardUi } from "@/lib/ui/dashboard-ui";
import { MapView } from "@/components/map/MapView";
import { TaskModal } from "@/components/module/TaskModal";
import { InlineText } from "@/components/ui/InlineText";
import { DateField } from "@/components/ui/DateField";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/utils/cn";
import { ResourcesPanel } from "@/components/resources/ResourcesPanel";

// The template editor: the SAME map the groups will use, owned by the
// teacher. Its own slim shell instead of the dashboard's (no identity, no
// member views, no informe) — title and brief edited in place, dates inline,
// the class code always at hand.

export function TemplateEditor({ fresh = false }: { fresh?: boolean }) {
  const { project, updateProject, addModule } = useProject();
  const { openModule } = useDashboardUi();
  const router = useRouter();
  const [welcome, setWelcome] = useState(fresh);

  const dismissWelcome = () => {
    setWelcome(false);
    // Drop ?nueva=1 so a reload doesn't celebrate again.
    router.replace(window.location.pathname, { scroll: false });
  };

  const taskCount = project.modules.length;

  const handleAdd = () => {
    const id = addModule();
    openModule(id);
  };

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-canvas">
      <header className="hero-mesh relative shrink-0 border-b border-line bg-surface/80 backdrop-blur">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 md:px-6">
          <Link
            href="/profesor"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm text-muted transition-colors hover:bg-surface-2 hover:text-ink"
          >
            <ArrowLeft className="h-4 w-4" />
            <span className="hidden sm:inline">Plantillas</span>
          </Link>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <InlineText
                value={project.title}
                onCommit={(title) => updateProject({ title })}
                placeholder="Título del trabajo"
                ariaLabel="Título de la plantilla"
                className="type-display -ml-1.5 text-xl md:text-2xl"
              />
              <span className="btn-gradient hidden shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold text-white shadow-card sm:inline">
                Plantilla
              </span>
            </div>
            <div className="ml-0.5 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted">
              <span className="inline-flex items-center gap-1.5">
                <CalendarClock className="h-3.5 w-3.5" />
                Inicio
                <DateField
                  value={project.startDate}
                  onChange={(startDate) => updateProject({ startDate })}
                  ariaLabel="Fecha de inicio del trabajo"
                  className="h-7 px-2 text-xs"
                />
              </span>
              <span className="inline-flex items-center gap-1.5">
                Entrega
                <DateField
                  value={project.dueDate}
                  onChange={(dueDate) => updateProject({ dueDate })}
                  ariaLabel="Fecha de entrega del trabajo"
                  className="h-7 px-2 text-xs"
                />
              </span>
              <span className="tabular-nums">
                {taskCount} {taskCount === 1 ? "tarea" : "tareas"}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <ClassCodeChip />
            <Button variant="primary" onClick={handleAdd}>
              <Plus className="h-4 w-4" />
              <span className="hidden sm:inline">Tarea</span>
            </Button>
          </div>
        </div>

        {/* The brief students read on the class-code page. */}
        <div className="border-t border-line/70 px-4 pb-2.5 pt-1.5 md:px-6">
          <InlineText
            value={project.description}
            onCommit={(description) => updateProject({ description })}
            placeholder="Instrucciones para los grupos — las verán al entrar con el código…"
            multiline
            ariaLabel="Instrucciones para los grupos"
            className="-ml-1.5 max-w-3xl text-sm text-ink-2"
          />
        </div>

        {/* The shared tools every group will set up (Word / PPT / GitHub). */}
        <div className="border-t border-line/70 px-4 py-2.5 md:px-6">
          <ResourcesPanel variant="strip" />
        </div>

        <AnimatePresence>
          {welcome && (
            <WelcomeBanner
              title={project.title}
              blocks={project.blocks.length}
              tasks={taskCount}
              onClose={dismissWelcome}
            />
          )}
        </AnimatePresence>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto">
        <MapView />
      </main>

      <TaskModal />
    </div>
  );
}

/**
 * The share affordance of the editor: the CLASS code. Copies the join link
 * students open; big and always visible — it IS the handoff to the class.
 */
function ClassCodeChip() {
  const { joinCode } = useProject();
  const [copied, setCopied] = useState(false);
  if (!joinCode) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}/p/${joinCode}`,
      );
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard unavailable: the visible code is still there to copy.
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      title="Copiar el enlace para la clase"
      className="btn-gradient rounded-xl p-[1.5px] shadow-card transition-transform active:scale-[0.97]"
    >
      <span
        className={cn(
          "inline-flex h-9 items-center gap-2 rounded-[10.5px] px-3 text-xs transition-colors",
          copied
            ? "bg-accent-soft text-accent"
            : "bg-surface text-muted hover:bg-surface-2 hover:text-ink",
        )}
      >
      {copied ? (
        <Check className="h-3.5 w-3.5 text-accent" />
      ) : (
        <Link2 className="h-3.5 w-3.5" />
      )}
      <span className="hidden text-[11px] font-medium uppercase tracking-wide sm:inline">
        {copied ? "Enlace copiado" : "Código de clase"}
      </span>
      <span className="font-mono font-semibold tracking-[0.15em] text-ink">{joinCode}</span>
      </span>
    </button>
  );
}

/**
 * The first look at a just-created plantilla: what got laid down, the one
 * thing left to do (share the code), and a small burst to mark the moment.
 */
function WelcomeBanner({
  title,
  blocks,
  tasks,
  onClose,
}: {
  title: string;
  blocks: number;
  tasks: number;
  onClose: () => void;
}) {
  const { joinCode } = useProject();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    if (!joinCode) return;
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/p/${joinCode}`);
      setCopied(true);
    } catch {
      // The code is on screen anyway.
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, height: 0 }}
      animate={{ opacity: 1, height: "auto" }}
      exit={{ opacity: 0, height: 0 }}
      transition={{ type: "spring", damping: 28, stiffness: 260 }}
      className="overflow-hidden border-t border-line/70"
    >
      <div className="relative flex flex-wrap items-center gap-x-5 gap-y-3 px-4 py-4 md:px-6">
        <Confetti />
        <span className="btn-gradient grid h-11 w-11 shrink-0 place-items-center rounded-2xl text-white shadow-raised">
          <PartyPopper className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink">
            «{title || "Tu plantilla"}» está lista
          </p>
          <p className="mt-0.5 text-xs text-muted">
            {blocks} {blocks === 1 ? "bloque" : "bloques"} y {tasks}{" "}
            {tasks === 1 ? "tarea" : "tareas"} de partida. Repasa las entregas
            de cada bloque en el mapa y comparte el código con la clase.
          </p>
        </div>
        {joinCode && (
          <button
            type="button"
            onClick={() => void copy()}
            className="btn-gradient inline-flex h-10 items-center gap-2 rounded-xl px-4 text-sm font-semibold text-white shadow-raised active:scale-[0.98]"
          >
            {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            {copied ? "Enlace copiado" : `Copiar enlace · ${joinCode}`}
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar"
          className="grid h-8 w-8 place-items-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-ink"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </motion.div>
  );
}

const CONFETTI_COLORS = ["#4f46e5", "#db2777", "#f97316", "#2a6fdb", "#16884a", "#9333ea"];

/** A one-shot burst from the banner's icon (CSS only, no library). */
function Confetti() {
  const bits = Array.from({ length: 18 }, (_, i) => {
    const angle = (i / 18) * Math.PI * 2;
    const dist = 60 + (i % 3) * 28;
    return {
      dx: Math.cos(angle) * dist,
      dy: Math.sin(angle) * dist * 0.6,
      rot: (i % 2 ? 1 : -1) * (120 + i * 17),
      color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      delay: (i % 5) * 30,
    };
  });
  return (
    <span aria-hidden className="pointer-events-none absolute left-9 top-1/2 md:left-11">
      {bits.map((b, i) => (
        <span
          key={i}
          className="confetti-bit absolute h-2 w-1.5 rounded-[1px]"
          style={
            {
              backgroundColor: b.color,
              animationDelay: `${b.delay}ms`,
              "--dx": `${b.dx}px`,
              "--dy": `${b.dy}px`,
              "--rot": `${b.rot}deg`,
            } as React.CSSProperties
          }
        />
      ))}
    </span>
  );
}
