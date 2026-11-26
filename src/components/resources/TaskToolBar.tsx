"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { Plus, X } from "lucide-react";
import { useProject } from "@/lib/data/ProjectProvider";
import {
  RESOURCE_KINDS,
  RESOURCE_KIND_META,
  type ProjectModule,
  type ResourceKind,
} from "@/lib/data/types";
import { DocTypeBadge } from "@/components/ui/DocTypeBadge";
import { ResourceButton } from "./ResourceSetup";
import { orderedResources } from "./ResourcesPanel";
import { cn } from "@/lib/utils/cn";

// "¿Con qué se hace?" — the tool a task is done in, picked with ONE click
// right under the task card. A kind the project doesn't use yet is declared
// on the spot (Word → a new "Memoria" resource), so creating a task and
// giving it its tool is the same gesture in the template editor and in a
// group. Once linked, the bar turns into "Se hace en X · Abrir".

export function TaskToolBar({ module }: { module: ProjectModule }) {
  const { project, setModuleResource, setModuleTool } = useProject();
  const [picking, setPicking] = useState(false);
  const resource = module.resourceId
    ? (project.resources.find((r) => r.id === module.resourceId) ?? null)
    : null;
  const fixed = module.locked;

  if (resource && !picking) {
    const docType = RESOURCE_KIND_META[resource.kind].docType;
    return (
      <motion.div
        layout
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        className="tool-glow mx-auto mt-5 flex w-fit max-w-full flex-wrap items-center justify-center gap-x-3 gap-y-2 rounded-2xl border border-line bg-surface py-2 pl-2 pr-3 shadow-card"
        style={{ ["--tool-glow" as string]: glowFor(resource.kind) }}
      >
        <DocTypeBadge docType={docType} scale={1.55} />
        <span className="text-sm text-ink-2">
          Se hace en{" "}
          <b className="font-semibold text-ink">
            {resource.name || "Sin nombre"}
          </b>
        </span>
        <ResourceButton resource={resource} size="sm" />
        {!fixed && (
          <button
            type="button"
            onClick={() => setPicking(true)}
            className="text-xs text-muted underline-offset-2 hover:text-ink hover:underline"
          >
            Cambiar
          </button>
        )}
      </motion.div>
    );
  }

  if (fixed) return null;

  const resources = orderedResources(project.resources);
  const kindsInUse = new Set(resources.map((r) => r.kind));
  const tiles: (
    | { key: string; kind: ResourceKind; label: string; resourceId: string }
    | { key: string; kind: ResourceKind; label: string; resourceId: null }
  )[] = [
    ...resources.map((r) => ({
      key: r.id,
      kind: r.kind,
      label: r.name || "Sin nombre",
      resourceId: r.id,
    })),
    ...RESOURCE_KINDS.filter((k) => !kindsInUse.has(k)).map((kind) => ({
      key: `new-${kind}`,
      kind,
      label: RESOURCE_KIND_META[kind].app,
      resourceId: null,
    })),
  ];

  return (
    <div className="mx-auto mt-5 flex max-w-full flex-col items-center gap-2.5">
      <p className="type-overline">¿Con qué se hace?</p>
      <div className="flex flex-wrap items-stretch justify-center gap-2">
        {tiles.map((tile, i) => (
          <motion.button
            key={tile.key}
            type="button"
            initial={{ opacity: 0, y: 8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ delay: i * 0.035, type: "spring", damping: 22, stiffness: 380 }}
            whileHover={{ y: -2 }}
            whileTap={{ scale: 0.96 }}
            onClick={() => {
              if (tile.resourceId) setModuleResource(module.id, tile.resourceId);
              else setModuleTool(module.id, tile.kind);
              setPicking(false);
            }}
            className={cn(
              "group/tile relative flex w-[92px] flex-col items-center gap-1.5 overflow-hidden rounded-2xl border bg-surface px-2 pb-2 pt-3 text-center shadow-card transition-[border-color,box-shadow] hover:shadow-raised",
              module.resourceId === tile.resourceId && tile.resourceId
                ? "border-ink"
                : "border-line hover:border-line-strong",
            )}
            style={{ ["--tool-glow" as string]: glowFor(tile.kind) }}
          >
            {/* Soft brand-coloured halo that wakes up on hover. */}
            <span
              aria-hidden
              className="pointer-events-none absolute inset-x-0 -top-6 h-14 opacity-0 blur-xl transition-opacity duration-300 group-hover/tile:opacity-60"
              style={{ background: "var(--tool-glow)" }}
            />
            <DocTypeBadge
              docType={RESOURCE_KIND_META[tile.kind].docType}
              scale={1.75}
              className="relative transition-transform duration-300 ease-[var(--ease-spring)] group-hover/tile:-rotate-6 group-hover/tile:scale-110"
            />
            <span className="relative line-clamp-2 text-[11px] font-medium leading-tight text-ink-2">
              {tile.label}
            </span>
            {!tile.resourceId && (
              <span className="relative inline-flex items-center gap-0.5 text-[10px] text-muted-2">
                <Plus className="h-2.5 w-2.5" />
                nuevo
              </span>
            )}
          </motion.button>
        ))}
        {(module.resourceId || picking) && (
          <button
            type="button"
            onClick={() => {
              setModuleResource(module.id, null);
              setPicking(false);
            }}
            className="flex w-[92px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-dashed border-line-strong px-2 py-3 text-[11px] font-medium text-muted transition-colors hover:border-danger hover:text-danger"
          >
            <X className="h-4 w-4" />
            Sin herramienta
          </button>
        )}
      </div>
    </div>
  );
}

/** A translucent brand colour for halos behind a tool. */
export function glowFor(kind: ResourceKind): string {
  return kind === "word"
    ? "#2a6fdb"
    : kind === "powerpoint"
      ? "#e0532a"
      : "#24292f";
}
