"use client";

import { useState } from "react";
import {
  ArrowRight,
  Check,
  ExternalLink,
  Loader2,
  Pencil,
  Settings2,
} from "lucide-react";
import { useProject } from "@/lib/data/ProjectProvider";
import {
  RESOURCE_KIND_META,
  type ProjectResource,
} from "@/lib/data/types";
import {
  checkResourceLink,
  fetchGithubRepo,
  parseGithubRepo,
} from "@/lib/data/resources";
import { Dialog } from "@/components/ui/Dialog";
import { Button } from "@/components/ui/Button";
import { DocTypeBadge } from "@/components/ui/DocTypeBadge";
import { cn } from "@/lib/utils/cn";

// The guided setup of a RECURSO: one student creates the shared file / repo,
// shares it so the whole group can edit, and pastes the link back. From then
// on every task linked to it shows "Abrir en Word" (etc.).

type Step = 0 | 1 | 2;

/** The open / configure affordance for a resource, used everywhere. */
export function ResourceButton({
  resource,
  size = "md",
  className,
}: {
  resource: ProjectResource;
  size?: "sm" | "md";
  className?: string;
}) {
  const { isTemplate } = useProject();
  const [open, setOpen] = useState(false);
  const meta = RESOURCE_KIND_META[resource.kind];

  if (isTemplate) {
    return (
      <span className={cn("text-xs text-muted", className)}>
        Cada grupo lo creará al empezar
      </span>
    );
  }

  return (
    <>
      {resource.url ? (
        <span className={cn("inline-flex items-center gap-1", className)}>
          <a
            href={resource.url}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg bg-ink font-medium text-canvas shadow-card transition-colors hover:bg-ink-hover",
              size === "sm" ? "h-7 px-2.5 text-xs" : "h-8 px-3 text-[13px]",
            )}
          >
            Abrir en {meta.app}
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
          <button
            type="button"
            onClick={() => setOpen(true)}
            title="Cambiar el enlace"
            aria-label={`Cambiar el enlace de ${resource.name}`}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-2 hover:text-ink"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
        </span>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg border border-dashed border-accent/60 bg-accent-soft font-medium text-accent transition-colors hover:border-accent",
            size === "sm" ? "h-7 px-2.5 text-xs" : "h-8 px-3 text-[13px]",
            className,
          )}
        >
          <Settings2 className="h-3.5 w-3.5" />
          {resource.kind === "github" ? "Crear el repositorio" : `Crear el ${meta.app}`}
        </button>
      )}
      <ResourceSetupDialog
        resource={resource}
        open={open}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

export function ResourceSetupDialog({
  resource,
  open,
  onClose,
}: {
  resource: ProjectResource;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      overline={RESOURCE_KIND_META[resource.kind].label}
      title={
        <span className="inline-flex items-center gap-2">
          <DocTypeBadge docType={RESOURCE_KIND_META[resource.kind].docType} />
          {resource.name || "Sin nombre"}
        </span>
      }
    >
      {/* Keyed on open so every opening starts fresh. */}
      {open && <SetupSteps resource={resource} onDone={onClose} />}
    </Dialog>
  );
}

function SetupSteps({
  resource,
  onDone,
}: {
  resource: ProjectResource;
  onDone: () => void;
}) {
  const { project, updateResource } = useProject();
  const meta = RESOURCE_KIND_META[resource.kind];
  const isRepo = resource.kind === "github";
  // Changing an existing link jumps straight to the paste step.
  const [step, setStep] = useState<Step>(resource.url ? 2 : 0);
  const [draft, setDraft] = useState(resource.url ?? "");
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const fileName = `${project.title} — ${resource.name}`.trim();

  const save = async () => {
    const check = checkResourceLink(resource.kind, draft);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    if (isRepo) {
      const ref = parseGithubRepo(check.url);
      if (!ref) return;
      setChecking(true);
      const repo = await fetchGithubRepo(ref);
      setChecking(false);
      if (!repo.ok) {
        setError(repo.error);
        return;
      }
    }
    updateResource(resource.id, { url: check.url });
    onDone();
  };

  const steps = isRepo
    ? ["Crear", "Invitar", "Pegar enlace"]
    : ["Crear", "Compartir", "Pegar enlace"];

  return (
    <div className="flex flex-col gap-5">
      <ol className="flex items-center gap-2 text-xs">
        {steps.map((label, i) => (
          <li key={label} className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setStep(i as Step)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2 py-1 font-medium transition-colors",
                i === step
                  ? "bg-ink text-canvas"
                  : i < step
                    ? "text-done"
                    : "text-muted hover:text-ink",
              )}
            >
              {i < step ? (
                <Check className="h-3.5 w-3.5" strokeWidth={3} />
              ) : (
                <span className="tabular-nums">{i + 1}</span>
              )}
              {label}
            </button>
            {i < steps.length - 1 && (
              <ArrowRight className="h-3 w-3 text-muted-2" />
            )}
          </li>
        ))}
      </ol>

      {step === 0 && (
        <StepBody
          lines={
            isRepo
              ? [
                  "Abre GitHub y crea un repositorio nuevo.",
                  <>
                    Ponle un nombre (por ejemplo{" "}
                    <b>{slug(project.title) || "trabajo-grupo"}</b>) y marca{" "}
                    <b>Public</b>: Groupy solo puede leer repositorios públicos.
                  </>,
                  "Pulsa «Create repository».",
                ]
              : [
                  <>
                    Se abrirá {meta.app} en el navegador. Entra con tu{" "}
                    <b>cuenta de la universidad</b> (Microsoft 365).
                  </>,
                  <>
                    Crea un {resource.kind === "word" ? "documento" : "presentación"} en
                    blanco y ponle de nombre <b>«{fileName}»</b>.
                  </>,
                ]
          }
        >
          <a
            href={meta.createUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setStep(1)}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-ink px-4 text-sm font-medium text-canvas shadow-card transition-colors hover:bg-ink-hover"
          >
            {isRepo ? "Crear repositorio en GitHub" : `Crear en ${meta.app}`}
            <ExternalLink className="h-4 w-4" />
          </a>
          <button
            type="button"
            onClick={() => setStep(isRepo ? 1 : 2)}
            className="text-xs text-muted underline-offset-2 hover:text-ink hover:underline"
          >
            {isRepo ? "Ya lo tengo creado" : "Ya existe: solo pegar el enlace"}
          </button>
        </StepBody>
      )}

      {step === 1 && (
        <StepBody
          lines={
            isRepo
              ? [
                  <>
                    En el repositorio ve a <b>Settings → Collaborators</b> y
                    pulsa <b>Add people</b>.
                  </>,
                  "Añade a cada compañero por su usuario de GitHub. Les llegará una invitación por correo que tienen que aceptar.",
                ]
              : [
                  <>
                    Arriba a la derecha pulsa <b>Compartir</b> y abre la
                    configuración del vínculo.
                  </>,
                  <>
                    Elige <b>Cualquier persona con el vínculo</b> y deja{" "}
                    <b>Puede editar</b>.
                  </>,
                  <>
                    Si tu cuenta no deja esa opción, elige{" "}
                    <b>Personas de tu organización</b>: tus compañeros entrarán
                    con su cuenta de la universidad.
                  </>,
                  <>
                    Pulsa <b>Copiar vínculo</b>.
                  </>,
                ]
          }
        >
          <Button variant="primary" onClick={() => setStep(2)}>
            {isRepo ? "Hecho" : "Ya lo he copiado"}
            <ArrowRight className="h-4 w-4" />
          </Button>
        </StepBody>
      )}

      {step === 2 && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
          className="flex flex-col gap-3"
        >
          <p className="text-sm text-ink-2">
            {isRepo
              ? "Pega el enlace del repositorio. Todas las tareas que lo usan tendrán un botón para abrirlo, y en cada entrega elegiréis el commit que entregáis."
              : `Pega el enlace. Todas las tareas que usan «${resource.name}» tendrán un botón para abrirlo.`}
          </p>
          <input
            autoFocus
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setError(null);
            }}
            inputMode="url"
            placeholder={
              isRepo
                ? "https://github.com/usuario/repositorio"
                : "https://…sharepoint.com/…"
            }
            aria-label="Enlace compartido"
            className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm outline-none transition-colors focus:border-accent"
          />
          {error && <p className="text-xs text-danger">{error}</p>}
          <div className="flex items-center gap-2">
            <Button type="submit" variant="primary" disabled={checking}>
              {checking ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Check className="h-4 w-4" />
              )}
              Guardar enlace
            </Button>
            {resource.url && (
              <span className="text-xs text-muted">
                Cambiarlo afecta a todo el grupo.
              </span>
            )}
          </div>
        </form>
      )}
    </div>
  );
}

function StepBody({
  lines,
  children,
}: {
  lines: React.ReactNode[];
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4">
      <ol className="flex flex-col gap-2.5">
        {lines.map((line, i) => (
          <li key={i} className="flex gap-2.5 text-sm text-ink-2">
            <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface-2 text-[11px] font-semibold tabular-nums text-muted">
              {i + 1}
            </span>
            <span>{line}</span>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-3">{children}</div>
    </div>
  );
}

function slug(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
}
