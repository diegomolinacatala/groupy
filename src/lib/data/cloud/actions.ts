"use server";

import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { CLOUD_UNREACHABLE } from "./call";
import type { Json, TablesUpdate } from "@/lib/supabase/database.types";
import {
  claimInputSchema,
  createGroupInputSchema,
  createProjectInputSchema,
  deleteMemberInputSchema,
  deleteTaskInputSchema,
  memberInputSchema,
  memberStrengthsInputSchema,
  rpcClaimResultSchema,
  rpcCreateGroupResultSchema,
  rpcCreateResultSchema,
  updateProjectInputSchema,
  upsertBlockInputSchema,
  upsertResourceInputSchema,
  upsertTaskInputSchema,
} from "./schemas";
import {
  blockToTaskRow,
  moduleToTaskRow,
  resourceToTaskRow,
  toRpcPayload,
} from "./mapping";
import { friendlyCloudError } from "./errors";

// Server Functions for the cloud slice. Expected failures are RETURN VALUES
// ({ ok: false, error }), never throws — the mirror logs them and the local
// state stays usable. Authorization lives in RLS + the SECURITY DEFINER RPCs;
// the checks here only produce friendlier errors.

type Supabase = Awaited<ReturnType<typeof createClient>>;

const INVALID_INPUT = { ok: false as const, error: "Datos no válidos." };
const NO_ANON_SESSION =
  "No se pudo crear la sesión anónima. ¿Está activado «Anonymous sign-ins» en Supabase?";
const NO_SESSION = {
  ok: false as const,
  error: "No hay sesión en este dispositivo.",
};

/**
 * First write from a device mints its anonymous session (cookie set is legal
 * inside a Server Function). Everything RLS does afterwards keys on this uid.
 */
async function ensureUser(
  supabase: Supabase,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) return { ok: true };
  const { data, error } = await supabase.auth.signInAnonymously();
  if (error || !data.user) {
    // status 0 / retryable = the request never reached Supabase (paused
    // project, DNS, network) — not a configuration problem.
    const unreachable = !error || isAuthRetryableFetchError(error);
    return { ok: false, error: unreachable ? CLOUD_UNREACHABLE : NO_ANON_SESSION };
  }
  return { ok: true };
}

export async function createCloudProject(
  input: unknown,
): Promise<
  | { ok: true; joinCode: string; projectId: string }
  | { ok: false; error: string }
> {
  const parsed = createProjectInputSchema.safeParse(input);
  if (!parsed.success) return INVALID_INPUT;

  const supabase = await createClient();
  const session = await ensureUser(supabase);
  if (!session.ok) return session;

  const { data, error } = await supabase.rpc("create_project_with_group", {
    payload: toRpcPayload(parsed.data),
  });
  if (error) return { ok: false, error: friendlyCloudError(error.message) };

  const result = rpcCreateResultSchema.safeParse(data);
  if (!result.success) {
    return { ok: false, error: "Respuesta inesperada del servidor." };
  }
  return {
    ok: true,
    joinCode: result.data.join_code,
    projectId: result.data.project_id,
  };
}

export async function claimCloudMember(
  input: unknown,
): Promise<{ ok: true; joinCode: string } | { ok: false; error: string }> {
  const parsed = claimInputSchema.safeParse(input);
  if (!parsed.success) return INVALID_INPUT;

  const supabase = await createClient();
  const session = await ensureUser(supabase);
  if (!session.ok) return session;

  const { data, error } = await supabase.rpc("claim_member", {
    p_member_id: parsed.data.memberId,
  });
  if (error) return { ok: false, error: humanizeClaimError(error.message) };

  const result = rpcClaimResultSchema.safeParse(data);
  if (!result.success) {
    return { ok: false, error: "Respuesta inesperada del servidor." };
  }
  return { ok: true, joinCode: result.data.join_code };
}

/**
 * Frees a claimed seat so its owner can claim it again from another device.
 * Anyone inside the group may do it (a teammate, or the owner before
 * switching); the RPC refuses outsiders and the teacher.
 */
export async function releaseCloudMember(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = claimInputSchema.safeParse(input);
  if (!parsed.success) return INVALID_INPUT;

  const supabase = await createClient();
  const { error } = await supabase.rpc("release_member", {
    p_member_id: parsed.data.memberId,
  });
  if (error) {
    if (
      error.code === "PGRST202" ||
      error.message.includes("Could not find the function")
    ) {
      return {
        ok: false,
        error:
          "Esta opción aún no está activada en el servidor. Pide ayuda a quien gestiona Groupy.",
      };
    }
    if (error.message.includes("NOT_A_MEMBER")) {
      return { ok: false, error: "Solo alguien del grupo puede liberar un acceso." };
    }
    return { ok: false, error: humanizeClaimError(error.message) };
  }
  return { ok: true };
}

function humanizeClaimError(message: string): string {
  if (message.includes("ALREADY_CLAIMED")) {
    return "Otra persona ya ha entrado con ese nombre.";
  }
  if (message.includes("ALREADY_MEMBER")) {
    return "Este dispositivo ya está dentro del grupo con otro nombre.";
  }
  if (message.includes("MEMBER_NOT_FOUND")) {
    return "Ese miembro ya no existe en el proyecto.";
  }
  if (message.includes("TEACHER_CANNOT_CLAIM")) {
    return "Estás dentro con una cuenta de profesor: los profesores no pueden ocupar el sitio de un alumno.";
  }
  return friendlyCloudError(message);
}

/**
 * Spawns a group from a class (template) code: the server copies the
 * template's tasks into a fresh project and declares the team unclaimed.
 * The caller claims their own seat right after (claimCloudMember).
 */
export async function createGroupFromTemplate(
  input: unknown,
): Promise<
  | {
      ok: true;
      joinCode: string;
      members: { id: string; name: string }[];
    }
  | { ok: false; error: string }
> {
  const parsed = createGroupInputSchema.safeParse(input);
  if (!parsed.success) return INVALID_INPUT;

  const supabase = await createClient();
  const session = await ensureUser(supabase);
  if (!session.ok) return session;

  const { data, error } = await supabase.rpc("create_group_from_template", {
    p_code: parsed.data.code,
    p_members: parsed.data.members.map((m) => ({
      name: m.name,
      color_key: m.colorKey,
    })),
  });
  if (error) {
    if (error.message.includes("TEMPLATE_NOT_FOUND")) {
      return { ok: false, error: "Ese código de clase ya no existe." };
    }
    return { ok: false, error: friendlyCloudError(error.message) };
  }

  const result = rpcCreateGroupResultSchema.safeParse(data);
  if (!result.success) {
    return { ok: false, error: "Respuesta inesperada del servidor." };
  }
  return {
    ok: true,
    joinCode: result.data.join_code,
    members: result.data.members,
  };
}

export async function updateCloudProject(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = updateProjectInputSchema.safeParse(input);
  if (!parsed.success) return INVALID_INPUT;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NO_SESSION;

  const { patch } = parsed.data;
  const row: TablesUpdate<"projects"> = {};
  if (patch.title !== undefined) row.title = patch.title;
  if (patch.description !== undefined) row.description = patch.description;
  if (patch.startDate !== undefined) row.start_date = patch.startDate;
  if (patch.dueDate !== undefined) row.due_at = patch.dueDate;
  if (patch.status !== undefined) row.status = patch.status;
  if (Object.keys(row).length === 0) return { ok: true };

  const { data, error } = await supabase
    .from("projects")
    .update(row)
    .eq("id", parsed.data.projectId)
    .select("id");
  if (error) return { ok: false, error: friendlyCloudError(error.message) };
  if (!data?.length) {
    return { ok: false, error: "Sin permiso para editar este proyecto." };
  }
  return { ok: true };
}

/**
 * Writes one member's strengths into the group's jsonb record
 * ({ [memberId]: string[] }). Read-modify-write: concurrent writers of
 * DIFFERENT members can race in theory; last write wins on the record —
 * acceptable at prototype scale.
 */
export async function setCloudMemberStrengths(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = memberStrengthsInputSchema.safeParse(input);
  if (!parsed.success) return INVALID_INPUT;

  const supabase = await createClient();
  const { memberId, strengths } = parsed.data;

  // RLS scopes both reads to the caller's own group.
  const memberRes = await supabase
    .from("group_members")
    .select("group_id")
    .eq("id", memberId)
    .single();
  if (memberRes.error) {
    return { ok: false, error: "Sin permiso para editar este miembro." };
  }
  const groupId = memberRes.data.group_id;

  const groupRes = await supabase
    .from("groups")
    .select("strengths")
    .eq("id", groupId)
    .single();
  if (groupRes.error) return { ok: false, error: friendlyCloudError(groupRes.error.message) };

  const current = groupRes.data.strengths;
  const record: { [key: string]: Json | undefined } =
    current && typeof current === "object" && !Array.isArray(current)
      ? { ...current }
      : {}; // legacy array shape → start the record fresh
  record[memberId] = strengths;

  const { data, error } = await supabase
    .from("groups")
    .update({ strengths: record })
    .eq("id", groupId)
    .select("id");
  if (error) return { ok: false, error: friendlyCloudError(error.message) };
  if (!data?.length) {
    return { ok: false, error: "Sin permiso para editar este grupo." };
  }
  return { ok: true };
}

export async function upsertCloudTask(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = upsertTaskInputSchema.safeParse(input);
  if (!parsed.success) return INVALID_INPUT;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tasks")
    .upsert(
      moduleToTaskRow(
        parsed.data.groupId,
        parsed.data.module,
        parsed.data.origin,
      ),
    )
    .select("id");
  if (error) return { ok: false, error: friendlyCloudError(error.message) };
  if (!data?.length) {
    return { ok: false, error: "Sin permiso para editar esta tarea." };
  }
  return { ok: true };
}

/** Blocks are stored as milestone `tasks` rows — see mapping.ts. */
export async function upsertCloudBlock(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = upsertBlockInputSchema.safeParse(input);
  if (!parsed.success) return INVALID_INPUT;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tasks")
    .upsert(
      blockToTaskRow(parsed.data.groupId, parsed.data.block, parsed.data.origin),
    )
    .select("id");
  if (error) return { ok: false, error: friendlyCloudError(error.message) };
  if (!data?.length) {
    return { ok: false, error: "Sin permiso para editar este bloque." };
  }
  return { ok: true };
}

/** Resources are stored as `tasks` rows of type "resource" — see mapping.ts. */
export async function upsertCloudResource(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = upsertResourceInputSchema.safeParse(input);
  if (!parsed.success) return INVALID_INPUT;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tasks")
    .upsert(
      resourceToTaskRow(
        parsed.data.groupId,
        parsed.data.resource,
        parsed.data.origin,
      ),
    )
    .select("id");
  if (error) return { ok: false, error: friendlyCloudError(error.message) };
  if (!data?.length) {
    return { ok: false, error: "Sin permiso para editar este recurso." };
  }
  return { ok: true };
}

export async function deleteCloudTask(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = deleteTaskInputSchema.safeParse(input);
  if (!parsed.success) return INVALID_INPUT;

  const supabase = await createClient();
  const { error } = await supabase
    .from("tasks")
    .delete()
    .eq("id", parsed.data.taskId)
    .eq("group_id", parsed.data.groupId);
  if (error) return { ok: false, error: friendlyCloudError(error.message) };
  return { ok: true };
}

export async function addCloudMember(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = memberInputSchema.safeParse(input);
  if (!parsed.success) return INVALID_INPUT;

  const { groupId, member } = parsed.data;
  const supabase = await createClient();
  // auth_uid stays null on purpose: the new teammate claims their own row
  // later; RLS rejects inserts that try to pre-bind an identity.
  const { data, error } = await supabase
    .from("group_members")
    .insert({
      id: member.id,
      group_id: groupId,
      display_name: member.name,
      email: member.email,
      role: member.role,
      color_key: member.colorKey,
      is_coordinator: member.isCoordinator,
    })
    .select("id");
  if (error) return { ok: false, error: friendlyCloudError(error.message) };
  if (!data?.length) {
    return { ok: false, error: "Sin permiso para añadir miembros." };
  }
  return { ok: true };
}

export async function updateCloudMember(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = memberInputSchema.safeParse(input);
  if (!parsed.success) return INVALID_INPUT;

  const { groupId, member } = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("group_members")
    .update({
      display_name: member.name,
      email: member.email,
      role: member.role,
      color_key: member.colorKey,
      is_coordinator: member.isCoordinator,
    })
    .eq("id", member.id)
    .eq("group_id", groupId)
    .select("id");
  if (error) return { ok: false, error: friendlyCloudError(error.message) };
  if (!data?.length) {
    return { ok: false, error: "Sin permiso para editar este miembro." };
  }
  return { ok: true };
}

export async function deleteCloudMember(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = deleteMemberInputSchema.safeParse(input);
  if (!parsed.success) return INVALID_INPUT;

  const { groupId, memberId, taskPatches } = parsed.data;
  const supabase = await createClient();
  const { error } = await supabase
    .from("group_members")
    .delete()
    .eq("id", memberId)
    .eq("group_id", groupId);
  if (error) return { ok: false, error: friendlyCloudError(error.message) };

  // Mirror the reducer's cascade: detach the member from every task that
  // referenced them. Errors here are non-fatal (worst case a dangling uuid
  // in assignees, which the mapping layer tolerates).
  for (const patch of taskPatches) {
    await supabase
      .from("tasks")
      .update({ assignees: patch.assigneeIds })
      .eq("id", patch.id)
      .eq("group_id", groupId);
  }
  return { ok: true };
}
