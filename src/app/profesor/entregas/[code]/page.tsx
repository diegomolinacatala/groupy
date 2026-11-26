import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTeacherUser } from "@/lib/auth/teacher";
import { loadTeacherEntregas } from "@/lib/data/cloud/teacher-load";
import { TeacherEntregasView } from "@/components/teacher/TeacherEntregasView";

// A group's block entregas, teacher-only. RLS is the gate (same as the
// delivered report): a code that isn't a group spawned from one of THIS
// teacher's templates doesn't resolve. Only what the group handed in shows.

export default async function TeacherEntregasPage({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  if (!/^[A-Za-z0-9]{4,12}$/.test(code)) notFound();

  const teacher = await getTeacherUser();
  if (!teacher) redirect("/profesor");

  const result = await loadTeacherEntregas(code);
  if (result.state === "not_found") notFound();

  if (result.state === "error") {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-canvas px-6 text-center">
        <p className="type-overline">Error</p>
        <h1 className="type-display max-w-md text-3xl leading-[1.1] text-ink">
          No se han podido abrir las entregas
        </h1>
        <p className="max-w-md text-sm text-muted">{result.message}</p>
        <Link
          href="/profesor"
          className="mt-2 inline-flex h-11 items-center rounded-xl bg-ink px-6 text-sm font-medium text-canvas transition-colors hover:bg-ink-hover"
        >
          Volver a tus plantillas
        </Link>
      </div>
    );
  }

  return (
    <TeacherEntregasView
      title={result.title}
      joinCode={result.joinCode}
      entregas={result.entregas}
    />
  );
}
