import type { ResourceKind } from "./types";

// Pure helpers for RECURSOS: link validation per kind and the public GitHub
// API (read-only, no auth — public repos only, a locked decision). GitHub is
// called from the BROWSER on purpose: unauthenticated requests are limited
// to 60/hour per IP, and the user's IP is a far better bucket than our
// server's shared one.

export type LinkCheck =
  | { ok: true; url: string }
  | { ok: false; error: string };

/**
 * Hosts a Microsoft 365 share link can live on. UPV tenants share from
 * `<tenant>-my.sharepoint.com` (OneDrive for work) or `<tenant>.sharepoint.com`
 * (Teams/SharePoint); personal accounts from onedrive.live.com / 1drv.ms.
 */
const MICROSOFT_HOSTS = [
  /(^|\.)sharepoint\.com$/,
  /(^|\.)onedrive\.live\.com$/,
  /^1drv\.ms$/,
  /(^|\.)office\.com$/,
  /(^|\.)officeapps\.live\.com$/,
  /(^|\.)cloud\.microsoft$/,
];

export interface GithubRepoRef {
  owner: string;
  repo: string;
}

/** github.com/<owner>/<repo>[.git][/…] → { owner, repo }. */
export function parseGithubRepo(raw: string): GithubRepoRef | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.hostname !== "github.com" && url.hostname !== "www.github.com") {
    return null;
  }
  const [owner, repoRaw] = url.pathname.split("/").filter(Boolean);
  if (!owner || !repoRaw) return null;
  const repo = repoRaw.replace(/\.git$/, "");
  const valid = /^[A-Za-z0-9-]{1,39}$/.test(owner) && /^[A-Za-z0-9._-]{1,100}$/.test(repo);
  return valid ? { owner, repo } : null;
}

export function githubRepoUrl(ref: GithubRepoRef): string {
  return `https://github.com/${ref.owner}/${ref.repo}`;
}

/** Shape check only — GitHub links are then confirmed against the API. */
export function checkResourceLink(kind: ResourceKind, raw: string): LinkCheck {
  const text = raw.trim();
  if (!text) return { ok: false, error: "Pega el enlace." };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, error: "Eso no parece un enlace (debe empezar por https://)." };
  }
  if (url.protocol !== "https:") {
    return { ok: false, error: "El enlace debe empezar por https://." };
  }

  if (kind === "github") {
    const ref = parseGithubRepo(text);
    if (!ref) {
      return {
        ok: false,
        error: "Debe ser el enlace del repositorio: https://github.com/usuario/repositorio",
      };
    }
    return { ok: true, url: githubRepoUrl(ref) };
  }

  if (!MICROSOFT_HOSTS.some((re) => re.test(url.hostname))) {
    return {
      ok: false,
      error:
        "Ese enlace no es de Microsoft 365. Cópialo desde «Compartir» en Word o PowerPoint.",
    };
  }
  return { ok: true, url: url.toString() };
}

// --- GitHub public API ------------------------------------------------------

export interface GithubRepoInfo {
  fullName: string;
  description: string | null;
  htmlUrl: string;
  defaultBranch: string;
  isPrivate: boolean;
  pushedAt: string | null;
}

export interface GithubCommit {
  sha: string;
  message: string;
  author: string;
  date: string;
  url: string;
}

export type GithubResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

async function githubGet(path: string): Promise<GithubResult<unknown>> {
  let res: Response;
  try {
    res = await fetch(`https://api.github.com${path}`, {
      headers: { Accept: "application/vnd.github+json" },
    });
  } catch {
    return { ok: false, error: "No se pudo contactar con GitHub. Revisa tu conexión." };
  }
  if (res.status === 404) {
    return {
      ok: false,
      error:
        "GitHub no encuentra ese repositorio. ¿Es público? Groupy solo puede leer repositorios públicos.",
    };
  }
  if (res.status === 403 || res.status === 429) {
    return {
      ok: false,
      error: "GitHub limita las consultas sin cuenta. Prueba de nuevo en unos minutos.",
    };
  }
  if (res.status === 409) {
    // "Git Repository is empty."
    return { ok: false, error: "El repositorio aún no tiene ningún commit." };
  }
  if (!res.ok) return { ok: false, error: `GitHub respondió ${res.status}.` };
  return { ok: true, data: await res.json() };
}

export async function fetchGithubRepo(
  ref: GithubRepoRef,
): Promise<GithubResult<GithubRepoInfo>> {
  const result = await githubGet(`/repos/${ref.owner}/${ref.repo}`);
  if (!result.ok) return result;
  const d = result.data as Record<string, unknown>;
  return {
    ok: true,
    data: {
      fullName: String(d.full_name ?? `${ref.owner}/${ref.repo}`),
      description: typeof d.description === "string" ? d.description : null,
      htmlUrl: String(d.html_url ?? githubRepoUrl(ref)),
      defaultBranch: String(d.default_branch ?? "main"),
      isPrivate: d.private === true,
      pushedAt: typeof d.pushed_at === "string" ? d.pushed_at : null,
    },
  };
}

export async function fetchGithubCommits(
  ref: GithubRepoRef,
  perPage = 20,
): Promise<GithubResult<GithubCommit[]>> {
  const result = await githubGet(
    `/repos/${ref.owner}/${ref.repo}/commits?per_page=${perPage}`,
  );
  if (!result.ok) return result;
  if (!Array.isArray(result.data)) {
    return { ok: false, error: "Respuesta inesperada de GitHub." };
  }
  const commits: GithubCommit[] = [];
  for (const raw of result.data as Record<string, unknown>[]) {
    const commit = (raw.commit ?? {}) as Record<string, unknown>;
    const author = (commit.author ?? {}) as Record<string, unknown>;
    const login = (raw.author as Record<string, unknown> | null)?.login;
    if (typeof raw.sha !== "string") continue;
    commits.push({
      sha: raw.sha,
      message: String(commit.message ?? "").slice(0, 2000),
      author: String(login ?? author.name ?? "").slice(0, 200),
      date: String(author.date ?? "").slice(0, 40),
      url: String(raw.html_url ?? `${githubRepoUrl(ref)}/commit/${raw.sha}`),
    });
  }
  return { ok: true, data: commits };
}

/** First line of a commit message. */
export function commitTitle(message: string): string {
  return message.split("\n")[0] ?? "";
}
