// Requests to GitHub's API. The types say what its documentation promises.

export const apiUrl = (path: string) =>
  `${process.env.GITHUB_API_URL ?? 'https://api.github.com'}${path}`;

export const apiHeaders = (token = process.env.GITHUB_TOKEN) => ({
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
});

export async function github<T = unknown>(
  path: string,
  {
    method = 'GET',
    body,
    token,
    signal,
  }: {
    method?: string;
    body?: object;
    token?: string | undefined;
    signal?: AbortSignal | undefined;
  } = {},
): Promise<T> {
  const res = await fetch(apiUrl(path), {
    method,
    headers: {
      ...apiHeaders(token),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) throw new Error(`GitHub ${method} ${path}: ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

/** Every page of a list; `key` names it when GitHub wraps the list in an object. */
export async function all<T>(
  path: string,
  { token, key, signal }: { token?: string; key?: string; signal?: AbortSignal | undefined } = {},
): Promise<T[]> {
  const items: T[] = [];
  for (let page = 1; page <= 30; page++) {
    const url = `${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`;
    const data = await github<T[] | Record<string, T[]>>(url, { token, signal });
    const batch = (key ? (data as Record<string, T[]>)[key] : data) as T[];
    items.push(...batch);
    if (batch.length < 100) break;
  }
  return items;
}

/** A repository path for a URL: each segment escaped, so `#` or `?` in a name is kept. */
export const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

/** One repository file at a ref, as text; '' when it does not exist. */
export async function readRepoFile(
  repo: string,
  path: string,
  ref: string,
  {
    token,
    signal,
    redirect,
  }: {
    token?: string | undefined;
    signal?: AbortSignal | undefined;
    redirect?: 'follow' | 'manual' | 'error' | undefined;
  } = {},
) {
  const options = {
    ...(signal ? { signal } : {}),
    ...(redirect ? { redirect } : {}),
  };
  const res = await fetch(
    apiUrl(`/repos/${repo}/contents/${encodePath(path)}?ref=${encodeURIComponent(ref)}`),
    { headers: apiHeaders(token), ...options },
  );
  if (res.status === 404) return '';
  if (!res.ok) throw new Error(`GitHub GET contents/${path}: ${res.status}`);
  const data = (await res.json()) as { type?: string; content?: string; download_url: string };
  if (Array.isArray(data) || data.type !== 'file') return '';
  if (data.content) return Buffer.from(data.content, 'base64').toString('utf8');
  const dl = await fetch(data.download_url, options);
  return dl.ok ? dl.text() : '';
}

/** List file names in a directory at a ref; [] when it does not exist. */
export async function listRepoDir(repo: string, dir: string, ref: string) {
  const res = await fetch(
    apiUrl(`/repos/${repo}/contents/${encodePath(dir)}?ref=${encodeURIComponent(ref)}`),
    { headers: apiHeaders() },
  );
  if (!res.ok) return [];
  const data = (await res.json()) as { type: string; path: string }[];
  return Array.isArray(data) ? data.filter(e => e.type === 'file').map(e => e.path) : [];
}
