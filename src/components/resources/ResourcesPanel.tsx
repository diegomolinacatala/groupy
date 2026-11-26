"use client";

import { Lock, Plus, Trash2 } from "lucide-react";
import { useProject } from "@/lib/data/ProjectProvider";
import {
  RESOURCE_KINDS,
  RESOURCE_KIND_META,
  type ProjectResource,
} from "@/lib/data/types";
import { InlineText } from "@/components/ui/InlineText";
import { DocTypeBadge } from "@/components/ui/DocTypeBadge";
import { ResourceButton } from "./ResourceSetup";
import { cn } from "@/lib/utils/cn";

// The group's shared tools (Word / PowerPoint / GitHub). The teacher declares
// them in the plantilla; in a group they arrive locked and one student sets
// each one up. Extra tools a group adds itself stay editable.

export function orderedResources(resources: ProjectResource[]): ProjectResource[] {
  return [...resources].sort((a, b) => a.order - b.order);
}

export function ResourcesPanel({
  variant = "card",
  className,
}: {
  /** "strip" = one compact row (template header); "card" = rail card. */
  variant?: "strip" | "card";
  className?: string;
}) {
  const { project, isTemplate, addResource, updateResource, deleteResource } =
    useProject();
  const resources = orderedResources(project.resources);

  const addButtons = (
    <div className="flex flex-wrap items-center gap-1.5">
      {RESOURCE_KINDS.map((kind) => (
        <button
          key={kind}
          type="button"
          onClick={() => addResource({ kind })}
          className="group/add inline-flex h-8 items-center gap-1.5 rounded-xl border border-dashed border-line-strong bg-surface/60 pl-1 pr-2.5 text-xs font-medium text-muted transition-all hover:-translate-y-px hover:border-accent hover:text-accent hover:shadow-card"
        >
          <DocTypeBadge
            docType={RESOURCE_KIND_META[kind].docType}
            className="opacity-70 grayscale transition-all group-hover/add:opacity-100 group-hover/add:grayscale-0"
          />
          <Plus className="h-3 w-3" />
          {RESOURCE_KIND_META[kind].app}
        </button>
      ))}
    </div>
  );

  if (variant === "strip") {
    return (
      <div className={cn("flex flex-wrap items-center gap-2", className)}>
        <span className="type-overline mr-1">Herramientas</span>
        {resources.map((resource) => (
          <span
            key={resource.id}
            className="animate-pop-in inline-flex h-8 items-center gap-1 rounded-xl border border-line bg-surface pl-1 pr-1 shadow-card"
          >
            <DocTypeBadge
              docType={RESOURCE_KIND_META[resource.kind].docType}
              scale={1.2}
            />
            <InlineText
              value={resource.name}
              onCommit={(name) => updateResource(resource.id, { name })}
              readOnly={resource.locked}
              placeholder="Nombre"
              ariaLabel={`Nombre de ${RESOURCE_KIND_META[resource.kind].label}`}
              className="w-auto max-w-40 py-0.5 text-xs font-medium [field-sizing:content]"
            />
            {!resource.locked && (
              <button
                type="button"
                onClick={() => {
                  if (window.confirm(`¿Quitar «${resource.name}»? Las tareas que lo usan quedarán sin herramienta.`)) {
                    deleteResource(resource.id);
                  }
                }}
                aria-label={`Quitar ${resource.name}`}
                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-2 transition-colors hover:text-danger"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </span>
        ))}
        {addButtons}
      </div>
    );
  }

  return (
    <section
      className={cn(
        "rounded-2xl border border-line bg-surface p-4 shadow-card",
        className,
      )}
    >
      <p className="type-overline">Herramientas del grupo</p>
      {resources.length === 0 && (
        <p className="mt-2 text-xs text-muted">
          {isTemplate
            ? "Añade el Word, el PowerPoint o el repositorio que usarán."
            : "Aún no hay documentos compartidos."}
        </p>
      )}
      <ul className="mt-3 flex flex-col gap-3">
        {resources.map((resource) => (
          <li key={resource.id} className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <DocTypeBadge
                docType={RESOURCE_KIND_META[resource.kind].docType}
              />
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink">
                {resource.name || "Sin nombre"}
              </span>
              {resource.locked && (
                <Lock
                  aria-label="Definido por el profesor"
                  className="h-3 w-3 shrink-0 text-muted-2"
                />
              )}
            </div>
            <ResourceButton resource={resource} size="sm" />
          </li>
        ))}
      </ul>
      {!isTemplate && <div className="mt-3 border-t border-line pt-3">{addButtons}</div>}
    </section>
  );
}
