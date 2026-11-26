import Link from "next/link";
import {
  ArrowLeft,
  ExternalLink,
  FileText,
  GitCommitHorizontal,
  Inbox,
} from "lucide-react";
import { RESOURCE_KIND_META } from "@/lib/data/types";
import type { TeacherEntrega } from "@/lib/data/cloud/teacher-load";
import { commitTitle } from "@/lib/data/resources";
import { DocTypeBadge } from "@/components/ui/DocTypeBadge";
import { formatShort } from "@/lib/utils/dates";

// What one group handed in, block by block, as the teacher sees it: the
// frozen PDF of every document (inline when it is a PDF), the live link as it
// was at submission time, and the exact GitHub commit delivered.

export function TeacherEntregasView({
  title,
  joinCode,
  entregas,
}: {
  title: string;
  joinCode: string;
  entregas: TeacherEntrega[];
}) {
  return (
    <div className="min-h-dvh bg-canvas">
      <header className="border-b border-line bg-surface/80 backdrop-blur">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-3 px-4 py-3 md:px-6">
          <Link
            href="/profesor"
            className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm text-muted transition-colors hover:bg-surface-2 hover:text-ink"
          >
            <ArrowLeft className="h-4 w-4" />
            Plantillas
          </Link>
          <div className="min-w-0 flex-1">
            <p className="type-overline">Entregas del grupo</p>
            <h1 className="type-display truncate text-xl text-ink">
              {title || "Grupo"}{" "}
              <span className="font-mono text-sm tracking-[0.12em] text-muted">
                {joinCode}
              </span>
            </h1>
          </div>
        </div>
      </header>

      <main className="mx-auto flex max-w-4xl flex-col gap-5 px-4 py-6 md:px-6">
        {entregas.length === 0 && (
          <div className="flex flex-col items-center gap-2 py-16 text-center">
            <Inbox className="h-6 w-6 text-muted-2" />
            <p className="text-sm text-muted">
              Este grupo aún no ha entregado ningún bloque.
            </p>
          </div>
        )}

        {entregas.map((entrega) => {
          const due = entrega.payload.due_date?.slice(0, 10) ?? null;
          const late =
            due !== null && entrega.submittedAt.slice(0, 10) > due;
          return (
            <section
              key={entrega.blockId}
              className="rounded-2xl border border-line bg-surface p-5 shadow-card"
            >
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h2 className="text-base font-semibold text-ink">
                  {entrega.payload.block_name || "Bloque"}
                </h2>
                <span className="text-xs text-muted">
                  Entregado el {formatDeliveredAt(entrega.submittedAt)}
                </span>
                {due && (
                  <span
                    className={
                      late
                        ? "rounded-full bg-danger-soft px-2 py-0.5 text-[11px] font-medium text-danger"
                        : "text-xs text-muted-2"
                    }
                  >
                    {late ? `Fuera de plazo (${formatShort(due)})` : `Plazo ${formatShort(due)}`}
                  </span>
                )}
              </div>

              <ul className="mt-4 flex flex-col gap-4">
                {entrega.payload.items.map((item) => {
                  const fileUrl = item.file
                    ? entrega.fileUrls[item.file.path]
                    : undefined;
                  const isPdf =
                    item.file?.mime === "application/pdf" ||
                    item.file?.name.toLowerCase().endsWith(".pdf");
                  return (
                    <li
                      key={item.resource_id}
                      className="flex flex-col gap-2 border-t border-line pt-4 first:border-t-0 first:pt-0"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <DocTypeBadge
                          docType={RESOURCE_KIND_META[item.kind].docType}
                        />
                        <span className="text-sm font-medium text-ink">
                          {item.name}
                        </span>
                        {item.url && (
                          <a
                            href={item.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs text-muted hover:text-ink"
                          >
                            {item.kind === "github"
                              ? item.url.replace("https://github.com/", "")
                              : "Documento vivo"}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>

                      {item.file && (
                        <div className="flex flex-col gap-2">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
                            <FileText className="h-3.5 w-3.5 text-muted" />
                            {item.file.name}
                            {fileUrl ? (
                              <a
                                href={fileUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
                              >
                                Abrir copia
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            ) : (
                              <span className="text-muted-2">
                                (no disponible)
                              </span>
                            )}
                          </div>
                          {fileUrl && isPdf && (
                            <iframe
                              src={fileUrl}
                              title={`${item.name} — copia entregada`}
                              className="h-[520px] w-full rounded-xl border border-line bg-surface-2"
                            />
                          )}
                        </div>
                      )}

                      {item.commit && (
                        <a
                          href={item.commit.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex items-start gap-2.5 rounded-xl border border-line bg-surface-2/50 px-3 py-2.5 transition-colors hover:border-line-strong"
                        >
                          <GitCommitHorizontal className="mt-0.5 h-4 w-4 shrink-0 text-muted" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-ink">
                              {commitTitle(item.commit.message) || "(sin mensaje)"}
                            </span>
                            <span className="mt-0.5 block text-xs text-muted">
                              <span className="font-mono">
                                {item.commit.sha.slice(0, 7)}
                              </span>
                              {item.commit.author && ` · ${item.commit.author}`}
                              {item.commit.date &&
                                ` · ${formatDeliveredAt(item.commit.date)}`}
                            </span>
                          </span>
                          <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" />
                        </a>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </main>
    </div>
  );
}

function formatDeliveredAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("es-ES", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Madrid",
  });
}
