"use client";

import { useEffect, useRef, useState } from "react";
import {
  Check,
  ExternalLink,
  FileUp,
  GitCommitHorizontal,
  Inbox,
  Loader2,
  Lock,
  Paperclip,
  RefreshCw,
  Send,
} from "lucide-react";
import { useProject } from "@/lib/data/ProjectProvider";
import {
  RESOURCE_KIND_META,
  type ProjectBlock,
  type ProjectResource,
} from "@/lib/data/types";
import {
  commitTitle,
  fetchGithubCommits,
  parseGithubRepo,
  type GithubCommit,
} from "@/lib/data/resources";
import { callCloud } from "@/lib/data/cloud/call";
import {
  getBlockEntregas,
  submitBlockEntrega,
  type BlockSubmissionSummary,
  type SubmitBlockInput,
} from "@/lib/data/cloud/entrega-actions";
import { loadBrowserClient } from "@/lib/supabase/lazy-client";
import { DocTypeBadge } from "@/components/ui/DocTypeBadge";
import { DateField } from "@/components/ui/DateField";
import { Button } from "@/components/ui/Button";
import { ResourceButton } from "@/components/resources/ResourceSetup";
import { orderedResources } from "@/components/resources/ResourcesPanel";
import { deadlineLabel, formatShort } from "@/lib/utils/dates";
import { cn } from "@/lib/utils/cn";

// The ENTREGA box at the end of a block. In the teacher's plantilla it is
// where they say WHAT the block delivers (which resources) and WHEN. In a
// group it is where the work is handed in: a static copy of every Word /
// PowerPoint (uploaded PDF) and the GitHub commit being delivered. The
// teacher sees a submission as soon as it lands; delivering again replaces it.

const ACCEPT =
  ".pdf,.docx,.pptx,.doc,.ppt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.presentationml.presentation";
const MAX_BYTES = 25 * 1024 * 1024;

export function EntregaBox({ block }: { block: ProjectBlock }) {
  const { isTemplate } = useProject();
  return isTemplate ? (
    <EntregaEditor block={block} />
  ) : (
    <EntregaSubmit block={block} />
  );
}

// --- Teacher: define the box -------------------------------------------------

function EntregaEditor({ block }: { block: ProjectBlock }) {
  const { project, toggleDeliverable, updateBlock } = useProject();
  const resources = orderedResources(project.resources);

  return (
    <section className="rounded-2xl border border-dashed border-line-strong bg-surface/60 p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Inbox className="h-4 w-4 text-muted" />
        <p className="text-sm font-medium text-ink">
          Entrega al terminar «{block.name || "este bloque"}»
        </p>
        <span className="ml-auto inline-flex items-center gap-1.5 text-xs text-muted">
          Fecha
          <DateField
            value={block.dueDate}
            onChange={(dueDate) => updateBlock(block.id, { dueDate })}
            ariaLabel="Fecha de entrega del bloque"
            className="h-7 px-2 text-xs"
          />
        </span>
      </div>
      {resources.length === 0 ? (
        <p className="mt-2 text-xs text-muted">
          Añade arriba en «Herramientas» el Word, el PowerPoint o el
          repositorio, y elige aquí cuáles se entregan.
        </p>
      ) : (
        <>
          <p className="mt-2 text-xs text-muted">
            ¿Qué tienen que entregar? Los documentos llegan como copia fija
            (PDF) y el repositorio como un commit concreto.
          </p>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {resources.map((resource) => {
              const active = block.deliverables.includes(resource.id);
              return (
                <button
                  key={resource.id}
                  type="button"
                  onClick={() => toggleDeliverable(block.id, resource.id)}
                  aria-pressed={active}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                    active
                      ? "border-ink bg-ink text-canvas"
                      : "border-line bg-surface text-ink-2 hover:border-line-strong",
                  )}
                >
                  {active && <Check className="h-3 w-3" strokeWidth={3} />}
                  {resource.name || "Sin nombre"}
                  <span className="font-mono text-[10px] opacity-70">
                    {RESOURCE_KIND_META[resource.kind].app}
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}

// --- Group: hand it in ---------------------------------------------------------

type Status =
  | { state: "loading" }
  | { state: "error"; message: string }
  | {
      state: "ready";
      canDeliver: boolean;
      groupId: string;
      submission: BlockSubmissionSummary | null;
    };

type Draft = Record<string, { file?: File; commitSha?: string }>;

function EntregaSubmit({ block }: { block: ProjectBlock }) {
  const { project, mode, joinCode, flushCloud } = useProject();
  const [status, setStatus] = useState<Status>(
    mode === "cloud" ? { state: "loading" } : { state: "ready", canDeliver: false, groupId: "", submission: null },
  );
  const [draft, setDraft] = useState<Draft>({});
  const [commits, setCommits] = useState<
    Record<string, { loading: boolean; error?: string; list: GithubCommit[] }>
  >({});
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);

  const resources = block.deliverables
    .map((id) => project.resources.find((r) => r.id === id))
    .filter((r): r is ProjectResource => Boolean(r));

  useEffect(() => {
    if (mode !== "cloud" || !joinCode) return;
    let cancelled = false;
    void callCloud(() => getBlockEntregas({ joinCode })).then((result) => {
      if (cancelled) return;
      if (!result.ok) {
        setStatus({ state: "error", message: result.error });
        return;
      }
      setStatus({
        state: "ready",
        canDeliver: result.canDeliver,
        groupId: result.groupId,
        submission:
          result.submissions.find((s) => s.blockId === block.id) ?? null,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [mode, joinCode, block.id]);

  // Load each repo's commit list once its link exists.
  const repoKey = resources
    .filter((r) => r.kind === "github")
    .map((r) => `${r.id}:${r.url ?? ""}`)
    .join("|");
  const loadCommits = (resource: ProjectResource) => {
    const ref = resource.url ? parseGithubRepo(resource.url) : null;
    if (!ref) return;
    setCommits((prev) => ({
      ...prev,
      [resource.id]: { loading: true, list: prev[resource.id]?.list ?? [] },
    }));
    void fetchGithubCommits(ref).then((result) => {
      setCommits((prev) => ({
        ...prev,
        [resource.id]: result.ok
          ? { loading: false, list: result.data }
          : { loading: false, error: result.error, list: [] },
      }));
      if (result.ok && result.data[0]) {
        const latest = result.data[0].sha;
        setDraft((prev) =>
          prev[resource.id]?.commitSha
            ? prev
            : { ...prev, [resource.id]: { ...prev[resource.id], commitSha: latest } },
        );
      }
    });
  };
  const loadCommitsRef = useRef(loadCommits);
  useEffect(() => {
    loadCommitsRef.current = loadCommits;
  });
  useEffect(() => {
    for (const resource of resources) {
      if (resource.kind === "github" && resource.url) {
        loadCommitsRef.current(resource);
      }
    }
    // repoKey captures exactly the inputs that matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repoKey]);

  if (resources.length === 0) return null;

  const submission =
    status.state === "ready" ? status.submission : null;
  const canDeliver = status.state === "ready" && status.canDeliver;
  // The local demo shows the rows too (what a class group would hand in),
  // just without the submit button.
  const showForm =
    (canDeliver || mode === "local") && (!submission || editing);

  const missing = resources.filter((r) => {
    const d = draft[r.id];
    if (RESOURCE_KIND_META[r.kind].needsFile) return !d?.file;
    return !r.url || !d?.commitSha;
  });

  const handleSubmit = async () => {
    if (status.state !== "ready" || sending || missing.length > 0) return;
    const question = submission
      ? "¿Volver a entregar? El profesor verá esta versión en lugar de la anterior."
      : `¿Entregar «${block.name}» al profesor? Lo verá en cuanto lo enviéis.`;
    if (!window.confirm(question)) return;
    setSending(true);
    setSendError(null);

    try {
      await flushCloud();
      const supabase = await loadBrowserClient();
      const items: SubmitBlockInput["items"] = [];
      for (const resource of resources) {
        const d = draft[resource.id] ?? {};
        if (RESOURCE_KIND_META[resource.kind].needsFile && d.file) {
          const path = `${status.groupId}/${block.id}/${crypto.randomUUID()}-${safeName(d.file.name)}`;
          const { error } = await supabase.storage
            .from("entregas")
            .upload(path, d.file, { contentType: d.file.type || undefined });
          if (error) {
            setSendError(`No se pudo subir «${d.file.name}»: ${error.message}`);
            setSending(false);
            return;
          }
          items.push({
            resourceId: resource.id,
            file: {
              path,
              name: d.file.name,
              size: d.file.size,
              mime: d.file.type,
            },
          });
        } else {
          const commit = commits[resource.id]?.list.find(
            (c) => c.sha === d.commitSha,
          );
          if (!commit) continue;
          items.push({ resourceId: resource.id, commit });
        }
      }

      const result = await callCloud(() =>
        submitBlockEntrega({ joinCode, blockId: block.id, items }),
      );
      setSending(false);
      if (!result.ok) {
        setSendError(result.error);
        return;
      }
      // Re-read to show exactly what the teacher now has.
      const fresh = await callCloud(() => getBlockEntregas({ joinCode }));
      if (fresh.ok) {
        setStatus({
          state: "ready",
          canDeliver: fresh.canDeliver,
          groupId: fresh.groupId,
          submission: fresh.submissions.find((s) => s.blockId === block.id) ?? null,
        });
      }
      setDraft({});
      setEditing(false);
    } catch {
      setSending(false);
      setSendError("No se pudo completar la entrega. Inténtalo de nuevo.");
    }
  };

  return (
    <section className="rounded-2xl border border-line bg-surface p-4 shadow-card">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Inbox className="h-4 w-4 text-muted" />
        <p className="text-sm font-medium text-ink">
          Entrega de «{block.name || "este bloque"}»
        </p>
        {block.dueDate && (
          <span
            title={formatShort(block.dueDate)}
            className="text-xs text-muted"
          >
            {deadlineLabel(block.dueDate)}
          </span>
        )}
        {block.locked && (
          <span
            title="Lo pide el profesor"
            className="inline-flex items-center gap-1 text-[11px] text-muted-2"
          >
            <Lock className="h-3 w-3" />
            Del profesor
          </span>
        )}
        {submission && (
          <span
            className="ml-auto inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
            style={{
              backgroundColor: "var(--color-done-soft)",
              color: "var(--color-done)",
            }}
          >
            <Check className="h-3 w-3" strokeWidth={3} />
            Entregado {formatDeliveredAt(submission.submittedAt)}
          </span>
        )}
      </div>

      {status.state === "error" && (
        <p className="mt-2 text-xs text-muted">
          No se ha podido comprobar la entrega: {status.message}
        </p>
      )}

      {submission && !editing && (
        <SubmissionSummary submission={submission} />
      )}

      {showForm && (
        <ul className="mt-3 flex flex-col divide-y divide-line">
          {resources.map((resource) => (
            <li key={resource.id} className="flex flex-col gap-2 py-3 first:pt-1 last:pb-1 sm:flex-row sm:items-center">
              <span className="flex min-w-0 items-center gap-2 sm:w-48">
                <DocTypeBadge
                  docType={RESOURCE_KIND_META[resource.kind].docType}
                />
                <span className="truncate text-sm font-medium text-ink">
                  {resource.name || "Sin nombre"}
                </span>
              </span>
              <div className="min-w-0 flex-1">
                {RESOURCE_KIND_META[resource.kind].needsFile ? (
                  <FilePick
                    resource={resource}
                    file={draft[resource.id]?.file ?? null}
                    onPick={(file) =>
                      setDraft((prev) => ({
                        ...prev,
                        [resource.id]: { ...prev[resource.id], file },
                      }))
                    }
                  />
                ) : !resource.url ? (
                  <span className="flex flex-wrap items-center gap-2 text-xs text-muted">
                    Aún no hay repositorio.
                    <ResourceButton resource={resource} size="sm" />
                  </span>
                ) : (
                  <CommitPick
                    state={commits[resource.id]}
                    value={draft[resource.id]?.commitSha ?? ""}
                    onReload={() => loadCommits(resource)}
                    onChange={(commitSha) =>
                      setDraft((prev) => ({
                        ...prev,
                        [resource.id]: { ...prev[resource.id], commitSha },
                      }))
                    }
                  />
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {status.state === "ready" && !canDeliver && (
        <p className="mt-2 text-xs text-muted">
          {mode === "local"
            ? "En la demo local las entregas no se envían: en un grupo creado con el código de clase, aquí se adjuntan los documentos y el commit para el profesor."
            : "Este proyecto no se creó con un código de clase, así que no hay profesor al que entregar."}
        </p>
      )}

      {canDeliver && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
          {showForm ? (
            <>
              <Button
                variant="primary"
                size="sm"
                disabled={sending || missing.length > 0}
                onClick={() => void handleSubmit()}
              >
                {sending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" />
                )}
                {submission ? "Volver a entregar" : "Entregar al profesor"}
              </Button>
              {missing.length > 0 && !sending && (
                <span className="text-xs text-muted">
                  Falta: {missing.map((r) => r.name).join(", ")}
                </span>
              )}
              {submission && (
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="text-xs text-muted hover:text-ink"
                >
                  Cancelar
                </button>
              )}
            </>
          ) : (
            <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
              <RefreshCw className="h-3.5 w-3.5" />
              Entregar una versión nueva
            </Button>
          )}
          {sendError && <p className="w-full text-xs text-danger">{sendError}</p>}
        </div>
      )}
    </section>
  );
}

function FilePick({
  resource,
  file,
  onPick,
}: {
  resource: ProjectResource;
  file: File | null;
  onPick: (file: File | undefined) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const app = RESOURCE_KIND_META[resource.kind].app;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-medium text-ink-2 transition-colors hover:bg-surface-2">
          {file ? <Paperclip className="h-3.5 w-3.5" /> : <FileUp className="h-3.5 w-3.5" />}
          {file ? "Cambiar archivo" : "Adjuntar copia (PDF)"}
          <input
            type="file"
            accept={ACCEPT}
            className="sr-only"
            onChange={(e) => {
              const picked = e.target.files?.[0];
              e.target.value = "";
              if (!picked) return;
              if (picked.size > MAX_BYTES) {
                setError("El archivo pasa de 25 MB.");
                return;
              }
              setError(null);
              onPick(picked);
            }}
          />
        </label>
        {file && (
          <span className="truncate text-xs text-ink-2">
            {file.name} · {formatBytes(file.size)}
          </span>
        )}
        {resource.url && !file && (
          <a
            href={resource.url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs text-muted hover:text-ink"
          >
            Abrir en {app}
            <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>
      {!file && (
        <span className="text-[11px] text-muted-2">
          En {app}: Archivo → Descargar como → Descargar como PDF.
        </span>
      )}
      {error && <span className="text-xs text-danger">{error}</span>}
    </div>
  );
}

function CommitPick({
  state,
  value,
  onChange,
  onReload,
}: {
  state: { loading: boolean; error?: string; list: GithubCommit[] } | undefined;
  value: string;
  onChange: (sha: string) => void;
  onReload: () => void;
}) {
  if (!state || state.loading) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-muted">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Leyendo commits de GitHub…
      </span>
    );
  }
  if (state.error) {
    return (
      <span className="flex flex-wrap items-center gap-2 text-xs text-danger">
        {state.error}
        <button type="button" onClick={onReload} className="text-muted underline hover:text-ink">
          Reintentar
        </button>
      </span>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <GitCommitHorizontal className="h-4 w-4 shrink-0 text-muted" />
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label="Commit que se entrega"
        className="h-8 min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 text-xs text-ink outline-none focus:border-accent"
      >
        {state.list.map((commit) => (
          <option key={commit.sha} value={commit.sha}>
            {commit.sha.slice(0, 7)} · {commitTitle(commit.message).slice(0, 60)}
            {commit.author ? ` · ${commit.author}` : ""}
          </option>
        ))}
      </select>
      <button
        type="button"
        onClick={onReload}
        title="Volver a leer los commits"
        aria-label="Volver a leer los commits"
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-surface-2 hover:text-ink"
      >
        <RefreshCw className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

/** What was handed in, as the teacher sees it (minus the file preview). */
export function SubmissionSummary({
  submission,
}: {
  submission: BlockSubmissionSummary;
}) {
  return (
    <ul className="mt-3 flex flex-col gap-2">
      {submission.payload.items.map((item) => (
        <li key={item.resource_id} className="flex flex-wrap items-center gap-2 text-xs">
          <DocTypeBadge docType={RESOURCE_KIND_META[item.kind].docType} />
          <span className="font-medium text-ink">{item.name}</span>
          {item.file && (
            <span className="text-muted">
              {item.file.name} · {formatBytes(item.file.size)}
            </span>
          )}
          {item.commit && (
            <a
              href={item.commit.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-muted hover:text-ink"
            >
              <span className="font-mono">{item.commit.sha.slice(0, 7)}</span>
              {commitTitle(item.commit.message).slice(0, 60)}
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </li>
      ))}
    </ul>
  );
}

function safeName(name: string): string {
  const clean = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/_+/g, "_");
  return clean.slice(-80) || "archivo";
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDeliveredAt(iso: string): string {
  return new Date(iso).toLocaleString("es-ES", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}
