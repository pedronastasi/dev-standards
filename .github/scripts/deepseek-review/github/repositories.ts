// Which other repositories a review may read: specs/001-the-reviewer-explores-code.md.

import { createSign } from 'node:crypto';
import { ToolError, openRepository } from './archive.ts';
import { all, encodePath, github, readRepoFile } from './api.ts';
import { PRIVATE_PATHS_FILE, declaredPrivatePaths, isPrivate } from '../material/private-paths.ts';
import { squash } from '../shared/text.ts';
import type {
  RepositoryRecord,
  Refused,
  Repository,
  App,
  OtherRepositories,
} from '../shared/types.ts';

type Installation = { id: number; account?: { login: string } | null };

const VISIBILITY = { public: 0, internal: 1, private: 2 };

/** A repository's visibility from GitHub's answer; undefined when it does not say. */
export function visibilityOf(
  repo: Partial<RepositoryRecord> | undefined,
): keyof typeof VISIBILITY | undefined {
  if (repo?.private === false) return 'public';
  if (repo?.private !== true) return undefined;
  return repo.visibility === 'internal' ? 'internal' : 'private';
}

/** A JWT that proves to GitHub that a request comes from the App. */
function appJwt(app: App) {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({ iat: now - 60, exp: now + 540, iss: app.id })}`;
  const signature = createSign('RSA-SHA256').update(unsigned).sign(app.privateKey, 'base64url');
  return `${unsigned}.${signature}`;
}

/** The owner of `owner/name`, as GitHub compares it. */
export const ownerOf = (name: string) => name.split('/')[0].toLowerCase();

export const sameName = (a: unknown, b: unknown) =>
  String(a).toLowerCase() === String(b).toLowerCase();

/** The App's installation on one owner's account. Throws when it is not installed there. */
async function installationOn(owner: string, app: App, signal?: AbortSignal) {
  const installations = await all<Installation>('/app/installations', {
    token: appJwt(app),
    signal,
  });
  const installation = installations.find(i => sameName(i.account?.login, owner));
  if (!installation) throw new Error('the App is not installed on this owner');
  return installation.id;
}

/** A token for one installation, with only the permissions asked for. */
async function mint(id: number, app: App, body: object, signal?: AbortSignal) {
  const path = `/app/installations/${id}/access_tokens`;
  return (
    await github<{ token: string }>(path, { method: 'POST', token: appJwt(app), body, signal })
  ).token;
}

/**
 * The App on one owner's account: the repositories it was given there, and a
 * read-only token for one of them. Throws when it is not installed there.
 */
async function appOn(owner: string, app: App, signal?: AbortSignal) {
  const id = await installationOn(owner, app, signal);
  // Enough to list them, and to read none.
  const token = await mint(id, app, { permissions: { metadata: 'read' } }, signal);
  return {
    repositories: await all<RepositoryRecord>('/installation/repositories', {
      token,
      key: 'repositories',
      signal,
    }),
    tokenFor: (name: string) =>
      mint(
        id,
        app,
        {
          repositories: [name.split('/')[1]],
          permissions: { contents: 'read', metadata: 'read' },
        },
        signal,
      ),
  };
}

/**
 * A token from the App on this repository's owner that reads the contents and
 * the pull requests of one repository, for its declaration of private paths and
 * its pull requests. Throws when the App cannot be used or lacks the permission.
 */
export async function pullRequestToken(app: App, repository: string, signal?: AbortSignal) {
  const id = await installationOn(ownerOf(repository), app, signal);
  return mint(
    id,
    app,
    {
      repositories: [repository.split('/')[1]],
      permissions: { contents: 'read', pull_requests: 'read', metadata: 'read' },
    },
    signal,
  );
}

/** The most repositories the model is told of, the last pushed to first. */
export const MAX_OFFERED = 100;

/**
 * The caller's `read-repositories`: '' for every repository of the owner,
 * `none` for no other one, or the only ones to read, one per line or
 * comma-separated. A list with nothing but notes means none.
 */
export function parseRepositories(text: string | undefined) {
  const entries = String(text ?? '')
    .split(/[\n,]/)
    .map(name => name.trim())
    .filter(Boolean);
  const names = [...new Set(entries.filter(name => !name.startsWith('#')))];
  const off = entries.length > 0 && (!names.length || names.some(n => sameName(n, 'none')));
  return { off, only: off || !names.length ? undefined : names };
}

/**
 * The other repositories a review may open: those with the same owner as
 * `caller`, GitHub's own record of the repository the pull request is in, that
 * are at least as visible as it. `only` narrows them and can add none. `app` is
 * optional, and never used for a public caller; without it only public ones are
 * found. It never throws.
 *
 * Returns `available` (name and description), `open(name)`, which gives one
 * for the tools or throws a ToolError, `refused`, which open() adds to, and a
 * `note` for the summary when fewer could be found than there may be.
 */
export async function findRepositories({
  caller,
  only,
  app,
  signal,
}: {
  caller: RepositoryRecord;
  only?: string[] | undefined;
  app?: App | undefined;
  signal?: AbortSignal | undefined;
}): Promise<OtherRepositories> {
  const callerName = caller.full_name;
  const owner = ownerOf(callerName);
  const callerRank = VISIBILITY[visibilityOf(caller) ?? 'public'];
  const mayRead = (repo: RepositoryRecord) =>
    typeof repo?.full_name === 'string' &&
    ownerOf(repo.full_name) === owner &&
    VISIBILITY[visibilityOf(repo) ?? 'private'] <= callerRank;
  const refused: Refused[] = [];
  const refuse = (name: string, why: string) => {
    refused.push({ name: name.replace(/`/g, ''), why });
    return new ToolError(`The repository ${name} cannot be read: ${why}.`);
  };

  let note = '';
  let installed: Awaited<ReturnType<typeof appOn>> | undefined;
  if (callerRank > VISIBILITY.public) {
    const onlyPublic = 'only public ones could be read, since';
    if (!app) note = `${onlyPublic} no GitHub App was given`;
    else
      installed = await appOn(owner, app, signal).catch(() => {
        note = `${onlyPublic} the GitHub App could not be used`;
        return undefined;
      });
  }
  const list =
    caller.owner?.type === 'Organization'
      ? `/orgs/${owner}/repos?type=public`
      : `/users/${owner}/repos?type=owner`;
  const visible = await all<RepositoryRecord>(list).catch(() => {
    note ||= 'GitHub failed to list the public ones';
    return [];
  });
  const found = new Map<string, RepositoryRecord>();
  for (const repo of [...(installed?.repositories ?? []), ...visible]) {
    if (!mayRead(repo) || sameName(repo.full_name, callerName)) continue;
    if (only && !only.some(name => sameName(name, repo.full_name))) continue;
    const key = repo.full_name.toLowerCase();
    if (!found.has(key)) found.set(key, repo);
  }
  for (const name of only ?? []) {
    if (sameName(name, callerName) || found.has(name.toLowerCase())) continue;
    if (!/^[\w.-]+\/[\w.-]+$/.test(name)) refuse(name, 'not an owner/name');
    else if (ownerOf(name) !== owner) refuse(name, 'it has another owner');
    else refuse(name, 'it cannot be read');
  }
  const byPush = [...found.values()].sort((a, b) =>
    String(b.pushed_at ?? '').localeCompare(String(a.pushed_at ?? '')),
  );
  if (byPush.length > MAX_OFFERED)
    note = [note, `only the ${MAX_OFFERED} last pushed to were offered, of ${byPush.length}`]
      .filter(Boolean)
      .join('; ');
  const available = byPush.slice(0, MAX_OFFERED).map(repo => ({
    name: repo.full_name,
    description: squash(repo.description).replace(/[<>]/g, '').slice(0, 100),
  }));

  async function open(name: string) {
    let repo: RepositoryRecord | undefined;
    let files: Repository | undefined;
    try {
      const inApp = installed?.repositories.some(r => sameName(r.full_name, name));
      const token = inApp ? await installed?.tokenFor(name) : undefined;
      // Asked again, since a name may now lead to a renamed or transferred
      // repository, or one whose visibility changed.
      repo = await github<RepositoryRecord>(`/repos/${name}`, { token });
      if (mayRead(repo) && sameName(repo.full_name, name)) {
        const branch = encodePath(String(repo.default_branch));
        const { sha } = (
          await github<{ object: { sha: string } }>(`/repos/${name}/git/ref/heads/${branch}`, {
            token,
          })
        ).object;
        const paths = declaredPrivatePaths(
          await readRepoFile(name, PRIVATE_PATHS_FILE, sha, { token }),
        );
        if (paths) {
          const hidden = (path: string) => path === PRIVATE_PATHS_FILE || isPrivate(path, paths);
          files = openRepository({ name, sha, token, hidden, signal });
        }
      } else repo = undefined;
    } catch {
      throw refuse(name, 'GitHub failed while it was opened');
    }
    if (!repo) throw refuse(name, 'it cannot be read');
    if (!files) throw refuse(name, `it has no usable \`${PRIVATE_PATHS_FILE}\``);
    return files;
  }
  return { available, open, refused, refuse, note };
}
