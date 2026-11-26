import type { ProjectMirror } from "../ProjectProvider";
import {
  addCloudMember,
  deleteCloudMember,
  deleteCloudTask,
  setCloudMemberStrengths,
  updateCloudMember,
  updateCloudProject,
  upsertCloudBlock,
  upsertCloudResource,
  upsertCloudTask,
} from "./actions";

export interface CloudContext {
  projectId: string;
  groupId: string;
  memberId: string;
  joinCode: string;
  /**
   * Ephemeral id of this mounted dashboard. Stamped into tasks.last_origin on
   * every write so the realtime subscription can drop our own echoes.
   */
  tabId: string;
}

type SyncResult = { ok: true } | { ok: false; error: string };

/**
 * Fire-and-forget echo of local edits to Supabase. A single promise chain
 * preserves order (a task must exist before its follow-up edits arrive);
 * failures are logged and skipped — the local reducer state stays the source
 * of truth for the session, the next full page load re-reads the DB.
 */
export function createCloudMirror(ctx: CloudContext): ProjectMirror {
  let chain: Promise<void> = Promise.resolve();

  const enqueue = (label: string, run: () => Promise<SyncResult>) => {
    chain = chain.then(async () => {
      try {
        const result = await run();
        if (!result.ok) {
          console.error(`[groupy] no se pudo sincronizar ${label}:`, result.error);
        }
      } catch (err) {
        console.error(`[groupy] no se pudo sincronizar ${label}:`, err);
      }
    });
  };

  return {
    updateProject: (patch) =>
      enqueue("el proyecto", () =>
        updateCloudProject({ projectId: ctx.projectId, patch }),
      ),
    upsertModule: (module) =>
      enqueue("la tarea", () =>
        upsertCloudTask({ groupId: ctx.groupId, module, origin: ctx.tabId }),
      ),
    deleteModule: (id) =>
      enqueue("la tarea", () =>
        deleteCloudTask({ groupId: ctx.groupId, taskId: id }),
      ),
    upsertBlock: (block) =>
      enqueue("el bloque", () =>
        upsertCloudBlock({ groupId: ctx.groupId, block, origin: ctx.tabId }),
      ),
    // A block is a milestone row in `tasks` — same delete path.
    deleteBlock: (id) =>
      enqueue("el bloque", () =>
        deleteCloudTask({ groupId: ctx.groupId, taskId: id }),
      ),
    upsertResource: (resource) =>
      enqueue("el recurso", () =>
        upsertCloudResource({
          groupId: ctx.groupId,
          resource,
          origin: ctx.tabId,
        }),
      ),
    // A resource is a `tasks` row too — same delete path.
    deleteResource: (id) =>
      enqueue("el recurso", () =>
        deleteCloudTask({ groupId: ctx.groupId, taskId: id }),
      ),
    addMember: (member) =>
      enqueue("el equipo", () =>
        addCloudMember({ groupId: ctx.groupId, member }),
      ),
    updateMember: (member) =>
      enqueue("el equipo", () =>
        updateCloudMember({ groupId: ctx.groupId, member }),
      ),
    deleteMember: (id, taskPatches) =>
      enqueue("el equipo", () =>
        deleteCloudMember({ groupId: ctx.groupId, memberId: id, taskPatches }),
      ),
    setMemberStrengths: (memberId, strengths) =>
      enqueue("las fortalezas", () =>
        setCloudMemberStrengths({ memberId, strengths }),
      ),
    // The chain never rejects (enqueue catches), so this only waits.
    flush: () => chain,
  };
}
