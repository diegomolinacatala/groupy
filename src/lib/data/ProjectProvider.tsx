"use client";

import {
  createContext,
  useContext,
  useEffect,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type {
  ChecklistItem,
  ModuleStatus,
  Project,
  ProjectBlock,
  ProjectModule,
  ProjectResource,
  ResourceKind,
  TaskDocType,
  TeamMember,
} from "./types";
import {
  clampImportance,
  IMPORTANCE_DEFAULT,
  RESOURCE_KIND_META,
} from "./types";
import { projectReducer } from "./reducer";
import {
  loadLocalIdentity,
  loadProject,
  resetProject,
  saveLocalIdentity,
  saveProject,
  subscribeLocalIdentity,
} from "./store";
import { orderedBlocks, wouldCreateCycle } from "./flow";
import { nextMemberColorKey } from "@/lib/utils/colors";
import { useCloudRealtime } from "./cloud/realtime";
import { useLiveRoom, type LiveRoom } from "./cloud/live";
import type { ProjectAction } from "./reducer";

const PLACEHOLDER: Project = {
  id: "",
  title: "",
  description: "",
  startDate: null,
  dueDate: null,
  status: "active",
  blocks: [],
  resources: [],
  members: [],
  modules: [],
  updatedAt: "",
};

export interface NewModuleInput {
  title?: string;
  dueDate?: string | null;
  /** Pre-assign the new task to a block; defaults to the first block. */
  blockId?: string | null;
  /** Pre-assign to a member (the per-column "+" in Organización). */
  assigneeId?: string | null;
  docType?: TaskDocType | null;
  /**
   * The tool the task is done in, by KIND: reuses the project's first
   * resource of that kind, or declares a new one. Overrides `docType`.
   */
  tool?: ResourceKind | null;
  /** Pin the new task at a board position (fractions 0–1), e.g. dbl-click. */
  mapX?: number | null;
  mapY?: number | null;
}

export interface NewMemberInput {
  name?: string;
  email?: string;
  role?: string;
}

export type ProjectMetaPatch = Partial<
  Pick<Project, "title" | "description" | "startDate" | "dueDate" | "status">
>;

/**
 * Echoes each local edit to a remote store. Calls are fire-and-forget: the
 * reducer state is the source of truth for the session, the mirror only has
 * to eventually converge (ordering is the mirror's own responsibility).
 */
export interface ProjectMirror {
  updateProject: (patch: ProjectMetaPatch) => void;
  upsertModule: (module: ProjectModule) => void;
  deleteModule: (id: string) => void;
  upsertBlock: (block: ProjectBlock) => void;
  deleteBlock: (id: string) => void;
  upsertResource: (resource: ProjectResource) => void;
  deleteResource: (id: string) => void;
  addMember: (member: TeamMember) => void;
  updateMember: (member: TeamMember) => void;
  deleteMember: (
    id: string,
    taskPatches: { id: string; assigneeIds: string[] }[],
  ) => void;
  setMemberStrengths: (memberId: string, strengths: string[]) => void;
  /** Resolves once every write queued so far has reached the store. */
  flush: () => Promise<void>;
}

export interface CloudBinding {
  /** Server-loaded snapshot; the reducer takes over from here. */
  project: Project;
  joinCode: string;
  /** The group_members row claimed by this browser's anonymous session. */
  currentMemberId: string | null;
  mirror: ProjectMirror;
  /** Ids the realtime subscription needs (filters + echo suppression). */
  projectId: string;
  groupId: string;
  /** Ephemeral id of this mounted dashboard (echo suppression). */
  tabId: string;
  /**
   * A TEMPLATE is a project without members, edited by its teacher: the
   * member-facing UI (estado, responsables, identity) hides itself.
   */
  kind?: "project" | "template";
}

interface ProjectApi {
  updateProject: (patch: ProjectMetaPatch) => void;
  addModule: (input?: NewModuleInput) => string;
  updateModule: (id: string, patch: Partial<ProjectModule>) => void;
  deleteModule: (id: string) => void;
  moveModuleToDate: (id: string, dueDate: string | null) => void;
  setModuleStatus: (id: string, status: ModuleStatus) => void;
  toggleAssignee: (moduleId: string, memberId: string) => void;
  /** Single-owner assignment (Organización drag): null clears. */
  assignToMember: (moduleId: string, memberId: string | null) => void;
  /** Adds/removes a direct dependency; silently refuses cycles. */
  toggleDependency: (moduleId: string, depId: string) => void;
  /** Moves the task to another block. */
  setModuleBlock: (moduleId: string, blockId: string) => void;
  setImportance: (moduleId: string, importance: number) => void;
  /** Free corkboard position (fractions 0–1); null resets to auto-layout. */
  setModulePosition: (
    moduleId: string,
    x: number | null,
    y: number | null,
  ) => void;
  /** Rewrites `order` following the given id order (subset allowed). */
  reorderModules: (orderedIds: string[]) => void;
  addBlock: (input?: { name?: string; mode?: ProjectBlock["mode"] }) => string;
  updateBlock: (id: string, patch: Partial<ProjectBlock>) => void;
  /** Refused while it is the last block; its tasks move to the first one. */
  deleteBlock: (id: string) => void;
  reorderBlocks: (orderedIds: string[]) => void;
  /** Declares a shared tool (Word / PowerPoint / GitHub repo). */
  addResource: (input: { kind: ResourceKind; name?: string }) => string;
  updateResource: (id: string, patch: Partial<ProjectResource>) => void;
  /** Refused for locked (plantilla) resources; unlinks tasks + entregas. */
  deleteResource: (id: string) => void;
  /** Links a task to a resource (null unlinks). */
  setModuleResource: (moduleId: string, resourceId: string | null) => void;
  /**
   * Links a task to a tool by KIND (reusing the first resource of that kind
   * or declaring it). The one-click path of the task popup's tool picker.
   */
  setModuleTool: (moduleId: string, kind: ResourceKind) => void;
  /** Toggles a resource in a block's entrega box. */
  toggleDeliverable: (blockId: string, resourceId: string) => void;
  addChecklistItem: (moduleId: string, text: string) => void;
  updateChecklistItem: (
    moduleId: string,
    itemId: string,
    patch: Partial<ChecklistItem>,
  ) => void;
  deleteChecklistItem: (moduleId: string, itemId: string) => void;
  addMember: (input?: NewMemberInput) => string;
  updateMember: (id: string, patch: Partial<TeamMember>) => void;
  deleteMember: (id: string) => void;
  setMemberStrengths: (memberId: string, strengths: string[]) => void;
  /** Local mode only: picks "quién soy" on this device; cloud is fixed. */
  setCurrentMember: (memberId: string | null) => void;
  reset: () => void;
}

interface ProjectContextValue extends ProjectApi {
  project: Project;
  isReady: boolean;
  /** "local" = localStorage demo, "cloud" = Supabase-backed shared project. */
  mode: "local" | "cloud";
  /** True inside the teacher's template editor (no members, no statuses). */
  isTemplate: boolean;
  joinCode: string | null;
  /** Member this session acts as (claimed in cloud, picked in local). */
  currentMemberId: string | null;
  /**
   * taskId → timestamp of the last edit that arrived FROM A TEAMMATE via
   * realtime. Views mount a one-shot glow keyed by the timestamp so remote
   * changes are noticeable without replaying on unrelated re-renders.
   */
  remoteGlow: ReadonlyMap<string, number>;
  /**
   * Waits for every pending cloud write (no-op locally). Call before anything
   * that snapshots the DB — e.g. delivering the report — so the last click
   * is in it.
   */
  flushCloud: () => Promise<void>;
}

const ProjectContext = createContext<ProjectContextValue | null>(null);

/**
 * Wraps the DB mirror so every durable edit is ALSO broadcast on the fast
 * ephemeral channel (live.tsx) the instant it happens. Peers apply the same
 * APPLY_REMOTE_* action ~80ms later instead of waiting ~0.5s on
 * postgres_changes; that slow path then reconciles and the reducer's equality
 * bail swallows the duplicate. Each mirror argument already IS the merged
 * object a remote action carries, so the broadcast is a straight re-tag.
 *
 * Strengths stay DB-only: they are rare, off the hot path, and their remote
 * action rewrites the whole record — not worth the fast path.
 */
function broadcastMirror(mirror: ProjectMirror, room: LiveRoom): ProjectMirror {
  return {
    updateProject: (patch) => {
      room.sendEdit({ type: "APPLY_REMOTE_PROJECT", patch });
      mirror.updateProject(patch);
    },
    upsertModule: (module) => {
      room.sendEdit({ type: "APPLY_REMOTE_MODULE", module });
      mirror.upsertModule(module);
    },
    deleteModule: (id) => {
      room.sendEdit({ type: "APPLY_REMOTE_TASKROW_DELETE", id });
      mirror.deleteModule(id);
    },
    upsertBlock: (block) => {
      room.sendEdit({ type: "APPLY_REMOTE_BLOCK", block });
      mirror.upsertBlock(block);
    },
    deleteBlock: (id) => {
      room.sendEdit({ type: "APPLY_REMOTE_TASKROW_DELETE", id });
      mirror.deleteBlock(id);
    },
    upsertResource: (resource) => {
      room.sendEdit({ type: "APPLY_REMOTE_RESOURCE", resource });
      mirror.upsertResource(resource);
    },
    deleteResource: (id) => {
      room.sendEdit({ type: "APPLY_REMOTE_TASKROW_DELETE", id });
      mirror.deleteResource(id);
    },
    addMember: (member) => {
      room.sendEdit({ type: "APPLY_REMOTE_MEMBER", member });
      mirror.addMember(member);
    },
    updateMember: (member) => {
      room.sendEdit({ type: "APPLY_REMOTE_MEMBER", member });
      mirror.updateMember(member);
    },
    deleteMember: (id, taskPatches) => {
      // Peers detach the member's task assignments in their own reducer
      // (DELETE_MEMBER), so the id alone is enough on the fast path.
      room.sendEdit({ type: "APPLY_REMOTE_MEMBER_DELETE", id });
      mirror.deleteMember(id, taskPatches);
    },
    setMemberStrengths: mirror.setMemberStrengths,
    flush: mirror.flush,
  };
}

export function ProjectProvider({
  children,
  cloud,
}: {
  children: ReactNode;
  cloud?: CloudBinding;
}) {
  // Cloud mode starts hydrated (server-fetched snapshot), so isReady is
  // immediately true and no storage effect runs.
  const [project, dispatch] = useReducer(
    projectReducer,
    cloud ? cloud.project : PLACEHOLDER,
  );
  const isReady = project.id !== "";
  const isCloud = cloud !== undefined;
  // The live room (cloud only) carries the broadcast-first fast path. When it
  // exists, every mirror write also broadcasts its APPLY_REMOTE_* twin.
  const room = useLiveRoom();
  const mirror =
    cloud?.mirror && room ? broadcastMirror(cloud.mirror, room) : (cloud?.mirror ?? null);

  // Local identity is device state, not project state — read through an
  // external store so SSR markup never depends on localStorage.
  const localMemberId = useSyncExternalStore(
    subscribeLocalIdentity,
    loadLocalIdentity,
    () => null,
  );

  useEffect(() => {
    if (!isCloud) dispatch({ type: "HYDRATE", project: loadProject() });
  }, [isCloud]);

  useEffect(() => {
    if (!isCloud && project.id !== "") saveProject(project);
  }, [isCloud, project]);

  // --- Realtime (cloud only): teammates' edits land here -------------------
  const [remoteGlow, setRemoteGlow] = useState<ReadonlyMap<string, number>>(
    () => new Map(),
  );

  const markRemoteGlow = (id: string) => {
    setRemoteGlow((prev) => {
      const now = Date.now();
      // The broadcast fast path already glowed this edit ~0.5s ago; when the
      // postgres_changes copy lands, keep the original timestamp so the
      // highlight doesn't restart on the reconciliation echo.
      const existing = prev.get(id);
      if (existing !== undefined && now - existing < 5000) return prev;
      const next = new Map<string, number>();
      // Self-pruning: stale entries drop whenever a new one comes in.
      for (const [key, ts] of prev) {
        if (now - ts < 5000) next.set(key, ts);
      }
      next.set(id, now);
      return next;
    });
  };

  const applyRemote = (action: ProjectAction) => {
    if (action.type === "APPLY_REMOTE_MODULE") {
      markRemoteGlow(action.module.id);
    }
    dispatch(action);
  };

  // No-ops in local mode (empty ids guard the subscription internally).
  useCloudRealtime({
    projectId: cloud?.projectId ?? "",
    groupId: cloud?.groupId ?? "",
    tabId: cloud?.tabId ?? "",
    apply: applyRemote,
  });

  // Broadcast-first fast path: teammates' edits arrive here in ~80ms (vs the
  // ~0.5s postgres_changes lag), applied through the SAME reducer actions.
  // applyRemote is read through a ref (kept fresh in an effect) so the
  // subscription only re-runs when the room itself changes.
  const applyRemoteRef = useRef(applyRemote);
  useEffect(() => {
    applyRemoteRef.current = applyRemote;
  });
  useEffect(() => {
    if (!room) return;
    return room.subscribeEdit((action) => applyRemoteRef.current(action));
  }, [room]);

  const currentMemberId = isCloud
    ? cloud.currentMemberId
    : localMemberId && project.members.some((m) => m.id === localMemberId)
      ? localMemberId
      : null;

  // The React Compiler memoizes this; no manual useMemo/useCallback needed.
  const findModule = (id: string) => project.modules.find((m) => m.id === id);

  /** First resource of a kind, or a freshly declared one (dispatched). */
  const resolveTool = (kind: ResourceKind): ProjectResource => {
    const existing = [...project.resources]
      .sort((a, b) => a.order - b.order)
      .find((r) => r.kind === kind);
    if (existing) return existing;
    const resource: ProjectResource = {
      id: crypto.randomUUID(),
      name: RESOURCE_KIND_META[kind].defaultName,
      kind,
      url: null,
      order: project.resources.length,
      locked: false,
    };
    dispatch({ type: "ADD_RESOURCE", resource });
    mirror?.upsertResource(resource);
    return resource;
  };

  // Single funnel for module edits: the mirror needs the merged module (a row
  // upsert), not the raw patch, and this is where both are known.
  const applyModulePatch = (id: string, patch: Partial<ProjectModule>) => {
    const current = findModule(id);
    dispatch({ type: "UPDATE_MODULE", id, patch });
    if (current) mirror?.upsertModule({ ...current, ...patch });
  };

  const api: ProjectApi = {
    updateProject: (patch) => {
      dispatch({ type: "UPDATE_PROJECT", patch });
      mirror?.updateProject(patch);
    },

    addModule: (input = {}) => {
      const firstBlock = orderedBlocks(project)[0];
      const tool = input.tool ? resolveTool(input.tool) : null;
      const newModule: ProjectModule = {
        id: crypto.randomUUID(),
        title: input.title ?? "",
        description: "",
        status: "todo",
        dueDate: input.dueDate ?? null,
        assigneeIds: input.assigneeId ? [input.assigneeId] : [],
        checklist: [],
        dependsOn: [],
        blockId: input.blockId ?? firstBlock?.id ?? null,
        importance: IMPORTANCE_DEFAULT,
        docType: tool
          ? RESOURCE_KIND_META[tool.kind].docType
          : (input.docType ?? null),
        resourceId: tool?.id ?? null,
        locked: false,
        mapX: input.mapX ?? null,
        mapY: input.mapY ?? null,
        order: project.modules.length,
        createdAt: new Date().toISOString(),
      };
      dispatch({ type: "ADD_MODULE", module: newModule });
      mirror?.upsertModule(newModule);
      return newModule.id;
    },

    updateModule: applyModulePatch,
    deleteModule: (id) => {
      // Plantilla tasks can't be deleted in a class group (the DB refuses
      // too — this keeps the UI from diverging from it).
      if (findModule(id)?.locked) return;
      dispatch({ type: "DELETE_MODULE", id });
      mirror?.deleteModule(id);
    },
    moveModuleToDate: (id, dueDate) => applyModulePatch(id, { dueDate }),
    setModuleStatus: (id, status) => applyModulePatch(id, { status }),

    toggleAssignee: (moduleId, memberId) => {
      const mod = findModule(moduleId);
      if (!mod) return;
      const assigneeIds = mod.assigneeIds.includes(memberId)
        ? mod.assigneeIds.filter((a) => a !== memberId)
        : [...mod.assigneeIds, memberId];
      applyModulePatch(moduleId, { assigneeIds });
    },

    assignToMember: (moduleId, memberId) => {
      applyModulePatch(moduleId, {
        assigneeIds: memberId ? [memberId] : [],
      });
    },

    toggleDependency: (moduleId, depId) => {
      const mod = findModule(moduleId);
      // Links live on the dependent task: a plantilla task's links are fixed.
      if (!mod || mod.locked || moduleId === depId) return;
      if (mod.dependsOn.includes(depId)) {
        applyModulePatch(moduleId, {
          dependsOn: mod.dependsOn.filter((d) => d !== depId),
        });
        return;
      }
      // Belt and braces: the map view already rejects cyclic drops.
      if (wouldCreateCycle(project, moduleId, depId)) return;
      applyModulePatch(moduleId, { dependsOn: [...mod.dependsOn, depId] });
    },

    setModuleBlock: (moduleId, blockId) => {
      if (!project.blocks.some((b) => b.id === blockId)) return;
      if (findModule(moduleId)?.locked) return;
      applyModulePatch(moduleId, { blockId });
    },

    setImportance: (moduleId, importance) => {
      applyModulePatch(moduleId, { importance: clampImportance(importance) });
    },

    setModulePosition: (moduleId, x, y) => {
      const clamp = (v: number | null) =>
        v === null ? null : Math.min(1, Math.max(0, v));
      applyModulePatch(moduleId, { mapX: clamp(x), mapY: clamp(y) });
    },

    reorderModules: (orderedIds) => {
      dispatch({ type: "REORDER_MODULES", orderedIds });
      // Mirror each re-ordered row with its new order value.
      const index = new Map(orderedIds.map((id, i) => [id, i]));
      for (const mod of project.modules) {
        const order = index.get(mod.id);
        if (order !== undefined && order !== mod.order) {
          mirror?.upsertModule({ ...mod, order });
        }
      }
    },

    addBlock: (input = {}) => {
      const block: ProjectBlock = {
        id: crypto.randomUUID(),
        name: input.name ?? "Nuevo bloque",
        mode: input.mode ?? "independent",
        order: project.blocks.length,
        deliverables: [],
        dueDate: null,
        locked: false,
      };
      dispatch({ type: "ADD_BLOCK", block });
      mirror?.upsertBlock(block);
      return block.id;
    },

    updateBlock: (id, patch) => {
      const current = project.blocks.find((b) => b.id === id);
      // Locked blocks: only the date may change (name, mode, entrega are the
      // teacher's).
      if (current?.locked) {
        const { dueDate } = patch;
        if (dueDate === undefined) return;
        patch = { dueDate };
      }
      dispatch({ type: "UPDATE_BLOCK", id, patch });
      if (current) mirror?.upsertBlock({ ...current, ...patch });
    },

    deleteBlock: (id) => {
      if (project.blocks.length <= 1) return;
      if (project.blocks.find((b) => b.id === id)?.locked) return;
      dispatch({ type: "DELETE_BLOCK", id });
      mirror?.deleteBlock(id);
    },

    reorderBlocks: (orderedIds) => {
      // The plantilla fixes its blocks' order: refuse any reorder that would
      // move one of them (the DB refuses too).
      const nextOrder = new Map(orderedIds.map((id, i) => [id, i]));
      if (
        project.blocks.some(
          (b) =>
            b.locked &&
            nextOrder.has(b.id) &&
            nextOrder.get(b.id) !== b.order,
        )
      ) {
        return;
      }
      dispatch({ type: "REORDER_BLOCKS", orderedIds });
      const index = new Map(orderedIds.map((id, i) => [id, i]));
      for (const block of project.blocks) {
        const order = index.get(block.id);
        if (order !== undefined && order !== block.order) {
          mirror?.upsertBlock({ ...block, order });
        }
      }
    },

    addResource: ({ kind, name }) => {
      const resource: ProjectResource = {
        id: crypto.randomUUID(),
        name: name ?? RESOURCE_KIND_META[kind].defaultName,
        kind,
        url: null,
        order: project.resources.length,
        locked: false,
      };
      dispatch({ type: "ADD_RESOURCE", resource });
      mirror?.upsertResource(resource);
      return resource.id;
    },

    updateResource: (id, patch) => {
      const current = project.resources.find((r) => r.id === id);
      dispatch({ type: "UPDATE_RESOURCE", id, patch });
      if (current) mirror?.upsertResource({ ...current, ...patch });
    },

    deleteResource: (id) => {
      const current = project.resources.find((r) => r.id === id);
      if (!current || current.locked) return;
      // Precompute the reducer's cascade so the mirror can persist it.
      const linked = project.modules.filter((m) => m.resourceId === id);
      const boxes = project.blocks.filter((b) => b.deliverables.includes(id));
      dispatch({ type: "DELETE_RESOURCE", id });
      for (const mod of linked) mirror?.upsertModule({ ...mod, resourceId: null });
      for (const block of boxes) {
        mirror?.upsertBlock({
          ...block,
          deliverables: block.deliverables.filter((d) => d !== id),
        });
      }
      mirror?.deleteResource(id);
    },

    setModuleResource: (moduleId, resourceId) => {
      const resource = resourceId
        ? project.resources.find((r) => r.id === resourceId)
        : null;
      if (resourceId && !resource) return;
      if (findModule(moduleId)?.locked) return;
      // The task's letter badge follows its tool, so every view that already
      // renders `docType` shows W / PPT / </> without knowing about resources.
      applyModulePatch(moduleId, {
        resourceId,
        docType: resource ? RESOURCE_KIND_META[resource.kind].docType : null,
      });
    },

    setModuleTool: (moduleId, kind) => {
      if (findModule(moduleId)?.locked) return;
      const resource = resolveTool(kind);
      applyModulePatch(moduleId, {
        resourceId: resource.id,
        docType: RESOURCE_KIND_META[kind].docType,
      });
    },

    toggleDeliverable: (blockId, resourceId) => {
      const block = project.blocks.find((b) => b.id === blockId);
      if (!block || block.locked) return;
      const deliverables = block.deliverables.includes(resourceId)
        ? block.deliverables.filter((d) => d !== resourceId)
        : [...block.deliverables, resourceId];
      dispatch({ type: "UPDATE_BLOCK", id: blockId, patch: { deliverables } });
      mirror?.upsertBlock({ ...block, deliverables });
    },

    addChecklistItem: (moduleId, text) => {
      const mod = findModule(moduleId);
      if (!mod) return;
      const item: ChecklistItem = {
        id: crypto.randomUUID(),
        text,
        done: false,
      };
      applyModulePatch(moduleId, { checklist: [...mod.checklist, item] });
    },

    updateChecklistItem: (moduleId, itemId, patch) => {
      const mod = findModule(moduleId);
      if (!mod) return;
      applyModulePatch(moduleId, {
        checklist: mod.checklist.map((c) =>
          c.id === itemId ? { ...c, ...patch } : c,
        ),
      });
    },

    deleteChecklistItem: (moduleId, itemId) => {
      const mod = findModule(moduleId);
      if (!mod) return;
      applyModulePatch(moduleId, {
        checklist: mod.checklist.filter((c) => c.id !== itemId),
      });
    },

    addMember: (input = {}) => {
      const member: TeamMember = {
        id: crypto.randomUUID(),
        name: input.name ?? "Nuevo miembro",
        email: input.email ?? "",
        role: input.role ?? "",
        colorKey: nextMemberColorKey(project.members.map((m) => m.colorKey)),
        isCoordinator: false,
        strengths: [],
      };
      dispatch({ type: "ADD_MEMBER", member });
      mirror?.addMember(member);
      return member.id;
    },

    updateMember: (id, patch) => {
      const current = project.members.find((m) => m.id === id);
      dispatch({ type: "UPDATE_MEMBER", id, patch });
      if (current) mirror?.updateMember({ ...current, ...patch });
    },

    deleteMember: (id) => {
      // Same cascade the reducer applies, precomputed so the mirror can
      // detach the member from those task rows too.
      const taskPatches = project.modules
        .filter((m) => m.assigneeIds.includes(id))
        .map((m) => ({
          id: m.id,
          assigneeIds: m.assigneeIds.filter((a) => a !== id),
        }));
      dispatch({ type: "DELETE_MEMBER", id });
      mirror?.deleteMember(id, taskPatches);
    },

    setMemberStrengths: (memberId, strengths) => {
      const clean = strengths.map((s) => s.trim()).filter(Boolean);
      dispatch({
        type: "UPDATE_MEMBER",
        id: memberId,
        patch: { strengths: clean },
      });
      // Strengths live on the group's jsonb record, not the member row —
      // a dedicated mirror call, not updateMember.
      mirror?.setMemberStrengths(memberId, clean);
    },

    setCurrentMember: (memberId) => {
      if (!isCloud) saveLocalIdentity(memberId);
    },

    // "Restore demo data" only makes sense for the local prototype; cloud
    // dashboards hide the button and this stays a no-op as a belt-and-braces.
    reset: () => {
      if (!isCloud) dispatch({ type: "RESET", project: resetProject() });
    },
  };

  const value: ProjectContextValue = {
    project,
    isReady,
    mode: isCloud ? "cloud" : "local",
    isTemplate: cloud?.kind === "template",
    joinCode: cloud?.joinCode ?? null,
    currentMemberId,
    remoteGlow,
    flushCloud: () => mirror?.flush() ?? Promise.resolve(),
    ...api,
  };

  return (
    <ProjectContext.Provider value={value}>{children}</ProjectContext.Provider>
  );
}

export function useProject(): ProjectContextValue {
  const ctx = useContext(ProjectContext);
  if (!ctx) {
    throw new Error("useProject must be used within a ProjectProvider");
  }
  return ctx;
}
