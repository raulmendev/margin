// `margin pr 123`: look up a pull request with the GitHub CLI and fetch its branches.

import { execFile } from 'node:child_process';
import { git } from './git.ts';

interface PrInfo {
  number: number;
  title: string;
  baseRefName: string;
  headRefName: string;
  headRefOid: string;
  isCrossRepository: boolean;
}

export interface PrRefs {
  base: string;
  head: string;
  title: string;
}

function gh(args: string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('gh', args, { cwd }, (err, stdout, stderr) => {
      if ((err as NodeJS.ErrnoException | null)?.code === 'ENOENT') {
        reject(new Error('`margin pr` needs the GitHub CLI (gh): https://cli.github.com'));
      } else if (err) reject(new Error((stderr || err.message).trim()));
      else resolve(stdout);
    });
  });
}

/**
 * Fetch a PR's base and head so they can be diffed locally. Same-repo PRs use the remote branch
 * names (stable, so notes follow the PR as it gets new commits); PRs from forks use the head commit.
 */
export async function prRefs(root: string, pr: string): Promise<PrRefs> {
  const fields = 'number,title,baseRefName,headRefName,headRefOid,isCrossRepository';
  const info = JSON.parse(await gh(['pr', 'view', pr, '--json', fields], root)) as PrInfo;
  const remotes = (await git(['remote'], root)).split('\n').filter(Boolean);
  const remote = remotes.includes('origin') ? 'origin' : remotes[0];
  if (!remote) throw new Error('this repository has no remote to fetch the pull request from');

  if (info.isCrossRepository) {
    await git(['fetch', '--quiet', remote, info.baseRefName, `pull/${info.number}/head`], root);
    return { base: `${remote}/${info.baseRefName}`, head: info.headRefOid, title: info.title };
  }
  await git(['fetch', '--quiet', remote, info.baseRefName, info.headRefName], root);
  return { base: `${remote}/${info.baseRefName}`, head: `${remote}/${info.headRefName}`, title: info.title };
}
