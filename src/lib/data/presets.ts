import type {
  BlockMode,
  ProjectBlock,
  ProjectModule,
  ProjectResource,
  ResourceKind,
} from "./types";
import { IMPORTANCE_DEFAULT, RESOURCE_KIND_META } from "./types";
import { addDaysISO, daysBetweenISO } from "@/lib/utils/dates";

// Starting points for a teacher's plantilla. A preset is the whole skeleton
// of a typical assignment — tools, blocks in order with their entrega box and
// date, a handful of tasks already linked to their tool — so "new template"
// is a 20-second decision instead of an empty map. Everything stays editable
// afterwards. Pure: the server action builds the rows from this.

export type PresetKey = "blank" | "memoria" | "software" | "completo";

export interface PresetMeta {
  key: PresetKey;
  title: string;
  blurb: string;
  tools: ResourceKind[];
  /** CSS gradient for the preset card's art. */
  art: string;
}

export const PRESETS: PresetMeta[] = [
  {
    key: "memoria",
    title: "Memoria + presentación",
    blurb: "Investigar, redactar la memoria y defenderla en clase.",
    tools: ["word", "powerpoint"],
    art: "linear-gradient(135deg, #5fb2f5 0%, #6d5cf0 55%, #ff8a63 100%)",
  },
  {
    key: "software",
    title: "Proyecto de software",
    blurb: "Análisis, desarrollo en un repositorio y documentación.",
    tools: ["github", "word"],
    art: "linear-gradient(135deg, #24292f 0%, #4f46e5 60%, #5fb2f5 100%)",
  },
  {
    key: "completo",
    title: "Proyecto completo",
    blurb: "Código, memoria y presentación final, por entregas.",
    tools: ["github", "word", "powerpoint"],
    art: "linear-gradient(135deg, #16884a 0%, #2a6fdb 50%, #e0532a 100%)",
  },
  {
    key: "blank",
    title: "En blanco",
    blurb: "Un bloque vacío y lo montas a tu manera.",
    tools: [],
    art: "linear-gradient(135deg, #e7e4da 0%, #f6f4ef 100%)",
  },
];

interface BlockSpec {
  name: string;
  mode: BlockMode;
  /** Resource kinds this block's entrega asks for. */
  delivers: ResourceKind[];
  tasks: { title: string; tool?: ResourceKind; importance?: number; chain?: boolean }[];
}

const SPECS: Record<Exclude<PresetKey, "blank">, BlockSpec[]> = {
  memoria: [
    {
      name: "Investigación",
      mode: "sequence",
      delivers: [],
      tasks: [
        { title: "Acotar el tema", importance: 7 },
        { title: "Buscar fuentes", chain: true },
        { title: "Fichas de lectura", tool: "word", chain: true },
      ],
    },
    {
      name: "Redacción",
      mode: "sequence",
      delivers: ["word"],
      tasks: [
        { title: "Esquema de la memoria", tool: "word" },
        { title: "Marco teórico", tool: "word", chain: true, importance: 7 },
        { title: "Resultados y discusión", tool: "word", chain: true, importance: 8 },
        { title: "Revisión cruzada", tool: "word", chain: true },
      ],
    },
    {
      name: "Presentación",
      mode: "sequence",
      delivers: ["word", "powerpoint"],
      tasks: [
        { title: "Diapositivas", tool: "powerpoint", importance: 7 },
        { title: "Ensayo de la defensa", chain: true },
      ],
    },
  ],
  software: [
    {
      name: "Análisis",
      mode: "sequence",
      delivers: ["word"],
      tasks: [
        { title: "Crear el repositorio", tool: "github", importance: 4 },
        { title: "Casos de uso", tool: "word", importance: 7 },
        { title: "Diseño de la arquitectura", tool: "word", chain: true },
      ],
    },
    {
      name: "Desarrollo",
      mode: "sequence",
      delivers: ["github"],
      tasks: [
        { title: "Modelo de datos", tool: "github" },
        { title: "Funcionalidad principal", tool: "github", chain: true, importance: 9 },
        { title: "Pruebas", tool: "github", chain: true, importance: 6 },
      ],
    },
    {
      name: "Entrega final",
      mode: "sequence",
      delivers: ["github", "word"],
      tasks: [
        { title: "Manual de uso", tool: "word" },
        { title: "Versión final etiquetada", tool: "github", importance: 6 },
      ],
    },
  ],
  completo: [
    {
      name: "Planificación",
      mode: "sequence",
      delivers: ["word"],
      tasks: [
        { title: "Crear el repositorio", tool: "github", importance: 4 },
        { title: "Propuesta del proyecto", tool: "word", importance: 7 },
      ],
    },
    {
      name: "Desarrollo",
      mode: "sequence",
      delivers: ["github"],
      tasks: [
        { title: "Primera versión", tool: "github", importance: 8 },
        { title: "Pruebas y correcciones", tool: "github", chain: true },
      ],
    },
    {
      name: "Cierre",
      mode: "sequence",
      delivers: ["github", "word", "powerpoint"],
      tasks: [
        { title: "Memoria final", tool: "word", importance: 8 },
        { title: "Presentación", tool: "powerpoint", importance: 7 },
        { title: "Ensayo de la defensa", chain: true },
      ],
    },
  ],
};

export interface BuiltPreset {
  resources: ProjectResource[];
  blocks: ProjectBlock[];
  modules: ProjectModule[];
}

/**
 * The preset's rows with fresh ids. Block entrega dates split the window
 * between `start` and `due` evenly (the last block lands on `due`); without
 * both dates blocks stay undated.
 */
export function buildPreset(
  key: PresetKey,
  start: string | null,
  due: string | null,
): BuiltPreset {
  if (key === "blank") {
    return {
      resources: [],
      blocks: [
        {
          id: crypto.randomUUID(),
          name: "General",
          mode: "independent",
          order: 0,
          deliverables: [],
          dueDate: due,
          locked: false,
        },
      ],
      modules: [],
    };
  }

  const specs = SPECS[key];
  const meta = PRESETS.find((p) => p.key === key)!;
  const resources: ProjectResource[] = meta.tools.map((kind, order) => ({
    id: crypto.randomUUID(),
    name:
      kind === "powerpoint"
        ? "Presentación final"
        : RESOURCE_KIND_META[kind].defaultName,
    kind,
    url: null,
    order,
    locked: false,
  }));
  const resourceOf = (kind: ResourceKind) =>
    resources.find((r) => r.kind === kind) ?? null;

  const span = start && due ? Math.max(daysBetweenISO(start, due), specs.length) : null;
  const now = new Date().toISOString();
  const blocks: ProjectBlock[] = [];
  const modules: ProjectModule[] = [];

  specs.forEach((spec, index) => {
    const block: ProjectBlock = {
      id: crypto.randomUUID(),
      name: spec.name,
      mode: spec.mode,
      order: index,
      deliverables: spec.delivers
        .map((kind) => resourceOf(kind)?.id)
        .filter((id): id is string => Boolean(id)),
      dueDate:
        start && span !== null
          ? index === specs.length - 1
            ? due
            : addDaysISO(start, Math.round((span * (index + 1)) / specs.length))
          : null,
      locked: false,
    };
    blocks.push(block);

    let previous: string | null = null;
    for (const task of spec.tasks) {
      const resource = task.tool ? resourceOf(task.tool) : null;
      const id = crypto.randomUUID();
      modules.push({
        id,
        title: task.title,
        description: "",
        status: "todo",
        dueDate: null,
        assigneeIds: [],
        checklist: [],
        dependsOn: task.chain && previous ? [previous] : [],
        blockId: block.id,
        importance: task.importance ?? IMPORTANCE_DEFAULT,
        docType: resource ? RESOURCE_KIND_META[resource.kind].docType : null,
        resourceId: resource?.id ?? null,
        locked: false,
        mapX: null,
        mapY: null,
        order: modules.length,
        createdAt: now,
      });
      previous = id;
    }
  });

  return { resources, blocks, modules };
}
