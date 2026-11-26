"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Check,
  FileText,
  Inbox,
  Link2,
  LogOut,
  Sparkles,
  Trash2,
} from "lucide-react";
import { NewTemplateSheet } from "./NewTemplateSheet";
import { DocTypeBadge } from "@/components/ui/DocTypeBadge";
import { DOC_TYPE_META, type TaskDocType } from "@/lib/data/types";
import type { SpawnedGroup, TeacherTemplate } from "@/lib/data/cloud/schemas";
import { deleteTeacherTemplate } from "@/lib/data/cloud/template-actions";
import { signOutTeacher } from "@/lib/auth/teacher-actions";
import { IconButton } from "@/components/ui/IconButton";
import { colorForKey, initialsFromName } from "@/lib/utils/colors";
import { formatShort } from "@/lib/utils/dates";
import { cn } from "@/lib/utils/cn";
import { formatDeliveredAt } from "@/components/report/print";

// The teacher's home: their templates, each with its CLASS code and the
// groups spawned from it. Deliberately roster-only — who is in each group and
// who has claimed their seat. Progress, tasks and checklists stay invisible
// until the group delivers its report (the hard rule); delivered reports get
// a link to the snapshot.

/** Group join code → ISO time its report was delivered. */
type Deliveries = Record<string, string>;
/** Group join code → number of blocks it has handed in. */
type EntregaCounts = Record<string, number>;

const firstName = (name: string): string => name.trim().split(/\s+/)[0] || name;

export function TeacherHome({
  templates,
  deliveries,
  entregas = {},
  email,
}: {
  templates: TeacherTemplate[];
  deliveries: Deliveries;
  entregas?: EntregaCounts;
  email: string;
}) {
  const router = useRouter();
  const [sheetOpen, setSheetOpen] = useState(false);
  const groupCount = templates.reduce((n, t) => n + t.groups.length, 0);
  const entregaCount = Object.values(entregas).reduce((n, c) => n + c, 0);

  const handleSignOut = async () => {
    await signOutTeacher();
    router.refresh();
  };

  return (
    <div className="min-h-dvh bg-canvas">
      <div className="hero-mesh">
        <header className="flex items-center justify-between px-6 py-4 md:px-10">
          <Link href="/" className="type-display text-xl text-ink">
            Groupy
          </Link>
          <div className="flex items-center gap-3">
            <span className="hidden text-sm text-muted sm:inline">{email}</span>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm text-muted transition-colors hover:bg-surface/70 hover:text-ink"
            >
              <LogOut className="h-4 w-4" />
              Salir
            </button>
          </div>
        </header>

        <section className="mx-auto w-full max-w-3xl px-6 pb-10 pt-8 md:pt-12">
          <div className="flex flex-wrap items-end justify-between gap-5">
            <div className="animate-rise">
              <p className="type-overline mb-2">Profesor</p>
              <h1 className="type-display text-4xl leading-[1.05] text-ink md:text-5xl">
                Tus <span className="text-gradient">plantillas</span>
              </h1>
              <p className="mt-3 max-w-md text-sm leading-relaxed text-muted">
                Diseña el trabajo una vez; cada grupo entra con el código de
                clase y te va entregando bloque a bloque.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSheetOpen(true)}
              className="btn-gradient animate-rise-delayed inline-flex h-12 items-center gap-2 rounded-2xl px-6 text-sm font-semibold text-white shadow-raised active:scale-[0.98]"
            >
              <Sparkles className="h-4 w-4" />
              Nueva plantilla
            </button>
          </div>

          {templates.length > 0 && (
            <div className="animate-rise-delayed mt-7 flex flex-wrap gap-2">
              <StatPill value={templates.length} label={templates.length === 1 ? "plantilla" : "plantillas"} />
              <StatPill value={groupCount} label={groupCount === 1 ? "grupo" : "grupos"} />
              <StatPill value={entregaCount} label={entregaCount === 1 ? "entrega" : "entregas"} />
            </div>
          )}
        </section>
      </div>

      <main className="mx-auto w-full max-w-3xl px-6 pb-24">
        {templates.length === 0 ? (
          <EmptyState onCreate={() => setSheetOpen(true)} />
        ) : (
          <ul className="flex flex-col gap-4">
            {templates.map((template, index) => (
              <TemplateCard
                key={template.id}
                index={index}
                template={template}
                deliveries={deliveries}
                entregas={entregas}
                onDeleted={() => router.refresh()}
              />
            ))}
          </ul>
        )}

        <p className="mt-10 text-xs leading-relaxed text-muted-2">
          Verás qué grupos se han creado y quién ha entrado en cada uno — nunca
          su trabajo en curso. Cada grupo te entrega su informe desde Groupy
          cuando lo da por terminado, y aparecerá aquí.
        </p>
      </main>

      <NewTemplateSheet open={sheetOpen} onClose={() => setSheetOpen(false)} />
    </div>
  );
}

function StatPill({ value, label }: { value: number; label: string }) {
  return (
    <span className="inline-flex items-baseline gap-1.5 rounded-full border border-line/80 bg-surface/70 px-3 py-1 text-xs text-muted shadow-card backdrop-blur">
      <b className="text-sm font-semibold tabular-nums text-ink">{value}</b>
      {label}
    </span>
  );
}

function EmptyState({ onCreate }: { onCreate: () => void }) {
  return (
    <div className="animate-rise relative flex flex-col items-start gap-5 overflow-hidden rounded-3xl border border-line bg-surface p-8 shadow-card">
      {/* The three tools, floating — what a plantilla is made of. */}
      <span aria-hidden className="pointer-events-none absolute right-6 top-6 hidden gap-3 sm:flex">
        {(["doc", "slides", "code"] as const).map((docType, i) => (
          <span
            key={docType}
            className="animate-float"
            style={{
              animationDelay: `${i * 0.6}s`,
              ["--float-rot" as string]: `${(i - 1) * 8}deg`,
            }}
          >
            <DocTypeBadge docType={docType} scale={2.2} />
          </span>
        ))}
      </span>
      <div>
        <h2 className="type-display text-2xl text-ink">
          Crea tu primera plantilla
        </h2>
        <p className="mt-2 max-w-md text-sm leading-relaxed text-muted">
          Elige un punto de partida (memoria, software, proyecto completo) y en
          un minuto tienes bloques, entregas y tareas con su Word, su
          PowerPoint o su repositorio. Los grupos entran con el código de
          clase, sin cuentas.
        </p>
      </div>
      <button
        type="button"
        onClick={onCreate}
        className="btn-gradient inline-flex h-11 items-center gap-2 rounded-xl px-5 text-sm font-semibold text-white shadow-raised active:scale-[0.98]"
      >
        <Sparkles className="h-4 w-4" />
        Nueva plantilla
      </button>
    </div>
  );
}

function TemplateCard({
  index,
  template,
  deliveries,
  entregas,
  onDeleted,
}: {
  index: number;
  template: TeacherTemplate;
  deliveries: Deliveries;
  entregas: EntregaCounts;
  onDeleted: () => void;
}) {
  const [deleting, setDeleting] = useState(false);

  const handleDelete = async () => {
    if (deleting) return;
    const groups = template.groups.length;
    const warning =
      groups > 0
        ? `¿Eliminar «${template.title}»? Los ${groups} grupos ya creados seguirán trabajando, pero el código de clase dejará de funcionar.`
        : `¿Eliminar «${template.title}»?`;
    if (!window.confirm(warning)) return;
    setDeleting(true);
    const result = await deleteTeacherTemplate({ templateId: template.id });
    if (!result.ok) {
      window.alert(result.error);
      setDeleting(false);
      return;
    }
    onDeleted();
  };

  return (
    <li
      style={{ animationDelay: `${80 + index * 70}ms` }}
      className={cn(
        "group/card animate-rise relative overflow-hidden rounded-2xl border border-line bg-surface p-5 pl-6 shadow-card transition-[opacity,box-shadow] hover:shadow-raised",
        deleting && "opacity-50",
      )}
    >
      {/* A gradient edge per template (stable by id) + its sheen on hover. */}
      <span
        aria-hidden
        className="absolute inset-y-0 left-0 w-1.5 overflow-hidden"
        style={{ backgroundImage: cardGradient(template.id) }}
      >
        <span className="preset-sheen absolute inset-0" />
      </span>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <Link
            href={`/profesor/plantilla/${template.id}`}
            className="type-display block truncate text-xl text-ink hover:underline"
          >
            {template.title || "Sin título"}
          </Link>
          <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted">
            {template.tools.length > 0 && (
              <span className="mr-1 inline-flex items-center gap-1">
                {template.tools.map((tool, i) =>
                  tool in DOC_TYPE_META ? (
                    <DocTypeBadge
                      key={i}
                      docType={tool as TaskDocType}
                      scale={1.05}
                      className="transition-transform duration-300 ease-[var(--ease-spring)] group-hover/card:-translate-y-0.5"
                    />
                  ) : null,
                )}
              </span>
            )}
            {template.task_count}{" "}
            {template.task_count === 1 ? "tarea" : "tareas"}
            {" · "}
            Entrega {formatShort(template.due_date)}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <CopyLinkChip code={template.join_code} label="Código de clase" />
          <Link
            href={`/profesor/plantilla/${template.id}`}
            className="inline-flex h-9 items-center rounded-xl border border-line bg-surface px-3.5 text-xs font-medium text-ink transition-colors hover:bg-surface-2"
          >
            Editar
          </Link>
          <IconButton
            label="Eliminar plantilla"
            tone="danger"
            onClick={() => void handleDelete()}
          >
            <Trash2 className="h-4 w-4" />
          </IconButton>
        </div>
      </div>

      <div className="mt-4 border-t border-line pt-3">
        {template.groups.length === 0 ? (
          <p className="text-xs text-muted-2">
            Ningún grupo todavía — comparte el código de clase y aparecerán
            aquí.
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {template.groups.map((group) => (
              <GroupRow
                key={group.join_code}
                group={group}
                deliveredAt={deliveries[group.join_code] ?? null}
                entregaCount={entregas[group.join_code] ?? 0}
              />
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}

/** One spawned group: roster avatars + names + claimed count + its link. */
function GroupRow({
  group,
  deliveredAt,
  entregaCount,
}: {
  group: SpawnedGroup;
  deliveredAt: string | null;
  entregaCount: number;
}) {
  const claimed = group.members.filter((m) => m.claimed).length;
  const names = group.members.map((m) => firstName(m.display_name)).join(", ");

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl px-2 py-1.5 transition-colors hover:bg-surface-2/60">
      <span className="flex -space-x-1.5">
        {group.members.slice(0, 5).map((member, index) => {
          const color = colorForKey(member.color_key);
          return (
            <span
              key={index}
              title={member.display_name}
              className={cn(
                "grid h-6 w-6 place-items-center rounded-full text-[9px] font-semibold ring-2 ring-surface",
                !member.claimed && "opacity-40",
              )}
              style={{ backgroundColor: color.bg, color: color.ink }}
            >
              {initialsFromName(member.display_name)}
            </span>
          );
        })}
      </span>
      <span className="min-w-0 flex-1 truncate text-sm text-ink-2">
        {names || "Grupo sin nombres"}
      </span>
      <span className="shrink-0 text-xs tabular-nums text-muted">
        {claimed}/{group.members.length} dentro
      </span>
      {entregaCount > 0 && (
        <Link
          href={`/profesor/entregas/${group.join_code}`}
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink-2 transition-colors hover:bg-surface-2"
        >
          <Inbox className="h-3.5 w-3.5" />
          {entregaCount} {entregaCount === 1 ? "entrega" : "entregas"}
        </Link>
      )}
      {deliveredAt ? (
        <Link
          href={`/profesor/informe/${group.join_code}`}
          title={`Entregado el ${formatDeliveredAt(deliveredAt)}`}
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg bg-done-soft px-2.5 text-xs font-medium text-done transition-[filter] hover:brightness-95"
        >
          <FileText className="h-3.5 w-3.5" />
          Ver informe
        </Link>
      ) : (
        <span className="shrink-0 text-xs text-muted-2">Sin entregar</span>
      )}
      <CopyLinkChip code={group.join_code} label="Enlace del grupo" compact />
    </li>
  );
}

const CARD_GRADIENTS = [
  "linear-gradient(180deg, #4f46e5, #db2777)",
  "linear-gradient(180deg, #2a6fdb, #16884a)",
  "linear-gradient(180deg, #e0532a, #9333ea)",
  "linear-gradient(180deg, #0ea5e9, #4f46e5)",
  "linear-gradient(180deg, #f59e0b, #db2777)",
];

function cardGradient(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0;
  return CARD_GRADIENTS[Math.abs(h) % CARD_GRADIENTS.length];
}

/** Copies the join link for a code; shows the code as the label. */
function CopyLinkChip({
  code,
  label,
  compact = false,
}: {
  code: string;
  label: string;
  compact?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/p/${code}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard unavailable: the visible code is still there to copy.
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      title={`${label} — copiar enlace`}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface text-xs text-muted transition-colors hover:bg-surface-2 hover:text-ink",
        compact ? "h-7 px-2" : "h-9 px-3",
      )}
    >
      {copied ? (
        <Check className="h-3.5 w-3.5 text-accent" />
      ) : (
        <Link2 className="h-3.5 w-3.5" />
      )}
      <span className="font-mono tracking-[0.12em]">
        {copied ? "Copiado" : code}
      </span>
    </button>
  );
}
