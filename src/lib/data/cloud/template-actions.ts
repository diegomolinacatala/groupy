"use server";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import {
  deleteTemplateInputSchema,
  rpcCreateTemplateResultSchema,
} from "./schemas";
import { friendlyCloudError } from "./errors";
import { buildPreset } from "../presets";
import { blockToTaskRow, moduleToTaskRow, resourceToTaskRow } from "./mapping";

// Teacher-only template mutations. Editing the template's CONTENT (tasks,
// blocks, title, dates) reuses the ordinary dashboard actions — a template is
// a project, and the teacher's RLS policies scope those writes to their own
// is_template rows. Only create/delete need dedicated entry points.

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const createTemplateInputSchema = z
  .object({
    title: z.string().trim().max(200).default(""),
    startDate: isoDate.nullable().default(null),
    dueDate: isoDate.nullable().default(null),
    preset: z.enum(["blank", "memoria", "software", "completo"]).default("blank"),
  })
  .default({ title: "", startDate: null, dueDate: null, preset: "blank" });

/**
 * Creates a template and, in the same call, lays down its starting point:
 * title + dates on the project, then the preset's resources, blocks (with
 * their entrega box and date) and tool-linked tasks. The skeleton is built
 * HERE from the preset key — never from client-supplied rows.
 */
export async function createTeacherTemplate(
  input?: unknown,
): Promise<
  { ok: true; templateId: string; joinCode: string } | { ok: false; error: string }
> {
  const parsed = createTemplateInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Datos no válidos." };
  const { title, startDate, dueDate, preset } = parsed.data;

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_template");
  if (error) {
    if (error.message.includes("TEACHER_ACCOUNT_REQUIRED")) {
      return { ok: false, error: "Necesitas una cuenta de profesor." };
    }
    return { ok: false, error: friendlyCloudError(error.message) };
  }

  const result = rpcCreateTemplateResultSchema.safeParse(data);
  if (!result.success) {
    return { ok: false, error: "Respuesta inesperada del servidor." };
  }
  const { project_id: projectId, group_id: groupId, join_code: joinCode } =
    result.data;

  // From here on the template EXISTS: a failure only means a thinner start,
  // so it is logged and the teacher still lands in the editor.
  const meta = await supabase
    .from("projects")
    .update({
      ...(title ? { title } : {}),
      start_date: startDate,
      due_at: dueDate,
    })
    .eq("id", projectId);
  if (meta.error) console.error("[template] meta not saved:", meta.error.message);

  const skeleton = buildPreset(preset, startDate, dueDate);
  // The RPC's starter "General" block is replaced by the preset's blocks.
  const wipe = await supabase
    .from("tasks")
    .delete()
    .eq("group_id", groupId)
    .eq("type", "milestone");
  if (wipe.error) {
    console.error("[template] starter block not replaced:", wipe.error.message);
  } else {
    const rows = [
      ...skeleton.resources.map((r) => resourceToTaskRow(groupId, r)),
      ...skeleton.blocks.map((b) => blockToTaskRow(groupId, b)),
      ...skeleton.modules.map((m) => moduleToTaskRow(groupId, m)),
    ];
    const insert = await supabase.from("tasks").insert(rows);
    if (insert.error) {
      console.error("[template] preset not inserted:", insert.error.message);
      // Never leave a template without a block (the map needs one).
      await supabase.from("tasks").insert(
        blockToTaskRow(groupId, {
          id: crypto.randomUUID(),
          name: "General",
          mode: "independent",
          order: 0,
          deliverables: [],
          dueDate: null,
          locked: false,
        }),
      );
    }
  }

  return { ok: true, templateId: projectId, joinCode };
}

/**
 * Deletes a template (its group + task rows cascade). Groups already spawned
 * from it keep working — their template_id just becomes null.
 */
export async function deleteTeacherTemplate(
  input: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const parsed = deleteTemplateInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Datos no válidos." };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("projects")
    .delete()
    .eq("id", parsed.data.templateId)
    .eq("is_template", true)
    .select("id");
  if (error) return { ok: false, error: friendlyCloudError(error.message) };
  if (!data?.length) {
    return { ok: false, error: "Sin permiso para borrar esta plantilla." };
  }
  return { ok: true };
}
