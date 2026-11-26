"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { friendlyCloudError } from "./errors";
import {
  blockSubmissionPayloadSchema,
  reportDeliveryInputSchema,
  rpcSubmitReportResultSchema,
  submitBlockInputSchema,
  type BlockSubmissionPayload,
} from "./schemas";

// Block entregas, student side. The browser uploads the static copies
// straight to the private `entregas` bucket (own-group folder, enforced by
// storage RLS); these actions read the group's submissions and call
// submit_block_delivery, which builds the snapshot from the rows.

type Failure = { ok: false; error: string };

export interface BlockSubmissionSummary {
  blockId: string;
  submittedAt: string;
  payload: BlockSubmissionPayload;
}

export type EntregaStatus =
  | {
      ok: true;
      /** Only class-code groups have a teacher to hand work to. */
      canDeliver: boolean;
      groupId: string;
      submissions: BlockSubmissionSummary[];
    }
  | Failure;

const INVALID: Failure = { ok: false, error: "Datos no válidos." };

const MIGRATION_PENDING =
  "Las entregas por bloque aún no están activadas en el servidor. Pide ayuda a quien gestiona Groupy.";

async function resolveGroup(joinCode: string) {
  const supabase = await createClient();
  const projectRes = await supabase
    .from("projects")
    .select("id, template_id")
    .eq("join_code", joinCode.toUpperCase())
    .eq("is_template", false)
    .maybeSingle();
  if (projectRes.error) {
    return { ok: false as const, error: friendlyCloudError(projectRes.error.message) };
  }
  if (!projectRes.data) {
    return { ok: false as const, error: "No formas parte de este proyecto." };
  }
  const groupRes = await supabase
    .from("groups")
    .select("id")
    .eq("project_id", projectRes.data.id)
    .order("created_at")
    .limit(1);
  if (groupRes.error) {
    return { ok: false as const, error: friendlyCloudError(groupRes.error.message) };
  }
  const group = groupRes.data[0];
  if (!group) return { ok: false as const, error: "El grupo del proyecto no existe." };
  return {
    ok: true as const,
    supabase,
    groupId: group.id,
    fromClassCode: projectRes.data.template_id !== null,
  };
}

export async function getBlockEntregas(input: unknown): Promise<EntregaStatus> {
  const parsed = reportDeliveryInputSchema.safeParse(input);
  if (!parsed.success) return INVALID;

  const group = await resolveGroup(parsed.data.joinCode);
  if (!group.ok) return group;

  const { data, error } = await group.supabase
    .from("block_submissions")
    .select("block_id, submitted_at, payload")
    .eq("group_id", group.groupId);
  if (error) {
    // Table missing = migration not pushed yet: the box still renders.
    if (error.code === "42P01" || error.code === "PGRST205") {
      return { ok: true, canDeliver: false, groupId: group.groupId, submissions: [] };
    }
    return { ok: false, error: friendlyCloudError(error.message) };
  }

  const submissions: BlockSubmissionSummary[] = [];
  for (const row of data ?? []) {
    const payload = blockSubmissionPayloadSchema.safeParse(row.payload);
    if (!payload.success) continue;
    submissions.push({
      blockId: row.block_id,
      submittedAt: row.submitted_at,
      payload: payload.data,
    });
  }
  return {
    ok: true,
    canDeliver: group.fromClassCode,
    groupId: group.groupId,
    submissions,
  };
}

export async function submitBlockEntrega(
  input: unknown,
): Promise<{ ok: true; submittedAt: string } | Failure> {
  const parsed = submitBlockInputSchema.safeParse(input);
  if (!parsed.success) return INVALID;

  const group = await resolveGroup(parsed.data.joinCode);
  if (!group.ok) return group;

  const { data, error } = await group.supabase.rpc("submit_block_delivery", {
    p_group_id: group.groupId,
    p_block_id: parsed.data.blockId,
    p_items: parsed.data.items.map((item) => ({
      resource_id: item.resourceId,
      ...(item.file ? { file: item.file } : {}),
      ...(item.commit ? { commit: item.commit } : {}),
    })),
  });
  if (error) return { ok: false, error: humanize(error) };

  const result = rpcSubmitReportResultSchema.safeParse(data);
  if (!result.success) {
    return { ok: false, error: "Respuesta inesperada del servidor." };
  }
  return { ok: true, submittedAt: result.data.submitted_at };
}

function humanize(error: { code?: string; message: string }): string {
  const m = error.message;
  if (error.code === "PGRST202" || m.includes("Could not find the function")) {
    return MIGRATION_PENDING;
  }
  if (m.includes("NOT_A_MEMBER")) return "Solo los miembros del grupo pueden entregar.";
  if (m.includes("NO_TEACHER")) {
    return "Este proyecto no se creó con un código de clase: no hay profesor al que entregar.";
  }
  if (m.includes("NOTHING_TO_DELIVER")) return "Este bloque no tiene entrega.";
  if (m.includes("MISSING_ITEM")) return "Falta algo por adjuntar.";
  if (m.includes("RESOURCE_NOT_SET_UP")) {
    return "Primero hay que crear el repositorio y pegar su enlace.";
  }
  if (m.includes("COMMIT_INVALID")) return "Elige un commit válido.";
  if (m.includes("FILE_INVALID")) return "Uno de los archivos no se subió bien. Vuelve a adjuntarlo.";
  return friendlyCloudError(m);
}

// Kept separate so the client can type its own call without importing zod.
export type SubmitBlockInput = z.input<typeof submitBlockInputSchema>;
