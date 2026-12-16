import { readFile, rename, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { validateProfile } from '../src/engine.ts';
import { buildResumePage } from './build-resume-page.mjs';

const root = process.cwd();
const owner = (process.env.LIVE_GITHUB_OWNER || 'giaphoang').trim();
const repository = (process.env.GITHUB_REPOSITORY || `${owner}/open-career-agent`).trim();
const token = process.env.GITHUB_TOKEN?.trim();
// Use the owner's local calendar date for the “checked” label; the ISO
// timestamp still records the exact UTC refresh time.
const date = new Intl.DateTimeFormat('en-CA', {
  timeZone: process.env.LIVE_TIME_ZONE?.trim() || 'America/Chicago',
  year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date());
const headers = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'open-career-agent-context-refresh',
  ...(token ? { Authorization: `Bearer ${token}` } : {}),
};

function siteBase() {
  const explicit = process.env.SITE_URL?.trim();
  if (explicit) return explicit.endsWith('/') ? explicit : `${explicit}/`;
  const [repoOwner, repoName] = repository.split('/');
  if (!repoOwner || !repoName) return `https://${owner}.github.io/open-career-agent/`;
  return repoName.toLowerCase() === `${repoOwner.toLowerCase()}.github.io`
    ? `https://${repoOwner.toLowerCase()}.github.io/`
    : `https://${repoOwner.toLowerCase()}.github.io/${repoName}/`;
}

const slug = value => value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const normalizeUrl = value => value.trim().replace(/\/+$/, '').toLowerCase();
const dateOnly = value => String(value || '').slice(0, 10);
const sentence = value => value.trim().replace(/\s+/g, ' ').replace(/[.?!]?$/, '.');
const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function getJson(path) {
  const response = await fetch(`https://api.github.com${path}`, { headers });
  if (!response.ok) throw new Error(`GitHub API ${path}: ${response.status} ${response.statusText}`);
  return response.json();
}

async function getReadme(fullName) {
  const response = await fetch(`https://api.github.com/repos/${fullName}/readme`, {
    headers: { ...headers, Accept: 'application/vnd.github.raw' },
  });
  if (!response.ok) return null;
  return response.text();
}

async function getRepos() {
  const repos = [];
  for (let page = 1; page <= 5; page++) {
    const batch = await getJson(`/users/${owner}/repos?per_page=100&type=owner&page=${page}`);
    repos.push(...batch);
    if (batch.length < 100) break;
  }
  return repos;
}

function cleanReadme(markdown, limit = 650) {
  const text = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/~~~[\s\S]*?~~~/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]*>/g, ' ')
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/^[ \t]*[-*+][ \t]+/gm, '')
    .replace(/[*_`>|]/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/g, ' ')
    .replace(/\+?\d[\d().\s-]{8,}\d/g, ' ')
    .replace(/\r/g, '')
    .replace(/\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit);
  const boundary = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '), cut.lastIndexOf(' '));
  return `${cut.slice(0, boundary > limit * 0.55 ? boundary : limit).trim()}…`;
}

function repoFromEvidence(profile) {
  const names = [];
  const seen = new Set();
  for (const project of profile.projects) {
    for (const id of project.evidenceIds) {
      const evidence = profile.evidence.find(item => item.id === id);
      const match = /^https:\/\/github\.com\/([^/]+)\/([^/#?]+)\/?$/.exec(evidence?.url ?? '');
      if (!match || match[1].toLowerCase() !== owner.toLowerCase()) continue;
      const name = match[2];
      if (!seen.has(name.toLowerCase())) { seen.add(name.toLowerCase()); names.push(name); }
    }
  }
  return names;
}

async function buildContext({ profile, resume }) {
  const user = await getJson(`/users/${owner}`);
  const repos = await getRepos();
  const own = repos.filter(repo => !repo.fork && !repo.private);
  const projectRepos = own
    .filter(repo => repo.name.toLowerCase() !== owner.toLowerCase())
    .sort((a, b) => new Date(b.pushed_at || b.updated_at) - new Date(a.pushed_at || a.updated_at));
  const featuredNames = repoFromEvidence(profile);
  const featured = featuredNames
    .map(name => projectRepos.find(repo => repo.name.toLowerCase() === name.toLowerCase()))
    .filter(Boolean);
  const featuredNamesLower = new Set(featured.map(repo => repo.name.toLowerCase()));
  const recent = projectRepos.filter(repo => !featuredNamesLower.has(repo.name.toLowerCase())).slice(0, 4);
  const metadataRepos = [...featured, ...recent];
  const profileRepoUrl = `https://github.com/${owner}/${owner}`;
  const mergedQuery = `author:${owner} is:pr is:merged is:public`;
  const [merged, mergedDetails] = await Promise.all([
    getJson(`/search/issues?q=${encodeURIComponent(mergedQuery)}&per_page=1`),
    getJson(`/search/issues?q=${encodeURIComponent(mergedQuery)}&per_page=100&sort=updated&order=desc`),
  ]);

  const liveEvidence = [];
  const baseEvidenceIds = new Set(profile.evidence.map(item => item.id));
  const evidenceByUrl = new Map(profile.evidence.map(item => [normalizeUrl(item.url), item]));
  const liveEvidenceById = new Map();
  const ensureEvidence = (id, label, url) => {
    const existing = evidenceByUrl.get(normalizeUrl(url));
    if (existing) return existing.id;
    const current = liveEvidenceById.get(id);
    if (current) {
      if (normalizeUrl(current.url) !== normalizeUrl(url)) throw new Error(`Evidence id conflict: ${id}`);
      return id;
    }
    if (baseEvidenceIds.has(id)) throw new Error(`Evidence id already used by the base profile: ${id}`);
    const item = { id, label, url };
    liveEvidenceById.set(id, item);
    liveEvidence.push(item);
    return id;
  };
  const repoEvidence = new Map();
  const repoEvidenceFor = repo => {
    if (repoEvidence.has(repo.name)) return repoEvidence.get(repo.name);
    const id = ensureEvidence(`gh-repo-${slug(repo.name)}`, `GitHub · ${repo.name}`, repo.html_url);
    repoEvidence.set(repo.name, id);
    return id;
  };

  const githubReposId = ensureEvidence('github-repos', 'GitHub · Giap’s public repositories', `https://github.com/${owner}?tab=repositories`);
  const mergedPrsId = ensureEvidence('github-merged-prs', 'GitHub · merged PRs authored by Giap', `https://github.com/search?q=${encodeURIComponent(mergedQuery)}&type=pullrequests`);
  const resumeId = ensureEvidence('resume', 'Giap Nguyen · resume', new URL('resume.html', siteBase()).href);
  const profileReadmeId = ensureEvidence('github-profile-readme', 'GitHub · Giap’s profile README', profileRepoUrl);

  const context = [];
  const faq = [];
  const repoList = own.map(repo => repo.name).sort((a, b) => a.localeCompare(b));
  context.push({
    id: 'github.repos',
    text: `Giap’s public non-fork repositories on GitHub (${repoList.length}), checked ${date}: ${repoList.join(', ')}.`,
    evidenceIds: [githubReposId],
  });
  for (const repo of metadataRepos) {
    context.push({
      id: `github.repo.${slug(repo.name)}`,
      text: `GitHub repository ${repo.name}${repo.language ? ` (${repo.language})` : ''}: ${repo.description || 'No description provided.'}${repo.topics?.length ? ` Topics: ${repo.topics.slice(0, 8).join(', ')}.` : ''} Last push: ${dateOnly(repo.pushed_at || repo.updated_at)}.`,
      evidenceIds: [repoEvidenceFor(repo)],
    });
  }
  for (const repo of metadataRepos) {
    const readme = await getReadme(repo.full_name);
    if (!readme) continue;
    const excerpt = cleanReadme(readme);
    if (excerpt.length < 80) continue;
    context.push({
      id: `github.readme.${slug(repo.name)}`,
      text: `GitHub README (${repo.name}), excerpt: ${excerpt}`,
      evidenceIds: [repoEvidenceFor(repo)],
    });
  }
  if (own.some(repo => repo.name.toLowerCase() === owner.toLowerCase())) {
    const readme = await getReadme(`${owner}/${owner}`);
    if (readme) {
      const excerpt = cleanReadme(readme);
      if (excerpt.length >= 80) {
        context.push({
          id: 'github.readme.profile',
          text: `GitHub profile README, excerpt: ${excerpt}`,
          evidenceIds: [profileReadmeId],
        });
      }
    }
  }

  const mergedByRepo = new Map();
  let ownMergedPrs = 0;
  for (const item of mergedDetails.items) {
    const parts = item.repository_url.split('/');
    const repoOwner = parts[parts.length - 2];
    if (repoOwner.toLowerCase() === owner.toLowerCase()) ownMergedPrs += 1;
    const repoName = `${repoOwner}/${parts[parts.length - 1]}`;
    mergedByRepo.set(repoName, (mergedByRepo.get(repoName) || 0) + 1);
  }
  const mergedBreakdown = merged.total_count === mergedDetails.items.length
    ? `${merged.total_count - ownMergedPrs} in repositories owned by others and ${ownMergedPrs} in Giap’s own repositories`
    : '';
  const repoCounts = [...mergedByRepo].sort((a, b) => b[1] - a[1]).map(([repo, count]) => `${repo}: ${count}`).join('; ');
  const recentMerges = mergedDetails.items.slice(0, 8).map(item => {
    const parts = item.repository_url.split('/');
    return `${parts[parts.length - 2]}/${parts[parts.length - 1]}#${item.number} ${item.title}`;
  }).join('; ');
  context.push({
    id: 'github.merged-prs',
    text: `GitHub currently lists ${merged.total_count} public merged PRs authored by Giap${mergedBreakdown ? ` (${mergedBreakdown})` : ''}${merged.total_count > mergedDetails.items.length ? ` (${mergedDetails.items.length} most recent inspected)` : ''}, checked ${date}.${repoCounts ? ` By repository: ${repoCounts}.` : ''}${recentMerges ? ` Recent: ${recentMerges}.` : ''}`,
    evidenceIds: [mergedPrsId],
  });

  const resumeExperience = name => resume.experience.find(item => item.organization.toLowerCase() === name.toLowerCase());
  const apple = resumeExperience('Apple');
  const finbud = resumeExperience('Finbud AI');
  const resumeFacts = [];
  if (apple) resumeFacts.push({
    id: 'resume.apple',
    text: `Resume — ${apple.organization} (${apple.location}), ${apple.title}, ${apple.period}: ${apple.bullets.join(' ')}`,
    evidenceIds: [resumeId],
  });
  if (finbud) resumeFacts.push({
    id: 'resume.finbud',
    text: `Resume — ${finbud.organization} (${finbud.location}), ${finbud.title}, ${finbud.period}: ${finbud.bullets.join(' ')}`,
    evidenceIds: [resumeId],
  });
  if (resume.education) resumeFacts.push({
    id: 'resume.education',
    text: `Resume education — ${resume.education.school}: ${resume.education.degree}, ${resume.education.period}, ${resume.education.detail}.`,
    evidenceIds: [resumeId],
  });
  context.push(...resumeFacts);

  faq.push({
    id: 'github-merged-prs',
    questions: [
      'How many merged PRs does Giap have?',
      'How many merged PR Giap have in opensource contribution?',
      'How many open-source pull requests has Giap merged?',
      'How many merged pull requests has Giap contributed?',
    ],
    answer: `GitHub currently reports ${merged.total_count} public merged pull requests authored by Giap${mergedBreakdown ? `: ${mergedBreakdown}` : ''} (checked ${date}).`,
    evidenceIds: [mergedPrsId],
    followUp: 'Would you like the list of merged PRs or the repositories they belong to?',
  });
  faq.push({
    id: 'github-repos',
    questions: ['How many repositories does Giap have?', 'How many public repositories does Giap have?', 'How many non-fork repositories does Giap have?'],
    answer: `GitHub currently lists ${user.public_repos} public repositories for Giap, including ${own.length} non-fork repositories (checked ${date}).`,
    evidenceIds: [githubReposId, 'github-profile'],
    followUp: 'Would you like the most recently updated projects?',
  });
  const latest = projectRepos[0];
  if (latest) faq.push({
    id: 'github-latest-repo',
    questions: ['What is Giap’s latest project?', 'What is Giap’s most recently updated repository?', 'What has Giap worked on most recently on GitHub?'],
    answer: `Giap’s most recently pushed non-fork project repository is ${latest.name}${latest.language ? ` (${latest.language})` : ''}: ${latest.description || 'no description provided'}. Last push: ${dateOnly(latest.pushed_at || latest.updated_at)}.`,
    evidenceIds: [repoEvidenceFor(latest)],
    followUp: 'Would you like the repository link or more details?',
  });
  faq.push({
    id: 'resume-awards',
    questions: ['What awards has Giap won?', 'What competitions has Giap won?', 'Does Giap have any awards?'],
    answer: `Giap’s resume lists: ${resume.awards.join('; ')}.`,
    evidenceIds: [resumeId],
    followUp: 'Would you like details on InsightLoop or the ICPC result?',
  });
  const insight = resume.projects.find(item => item.name === 'InsightLoop');
  if (insight) faq.push({
    id: 'resume-insightloop',
    questions: ['What is InsightLoop?', 'Tell me about InsightLoop.', 'What did Giap build at HackNYU?'],
    answer: `${insight.name}${insight.badge ? ` (${insight.badge})` : ''} is an on-device multimodal tutoring system. ${insight.bullets.join(' ')}`,
    evidenceIds: [resumeId],
    followUp: 'Would you like the stack or the demo details?',
  });
  faq.push({
    id: 'resume-skills',
    questions: ['What is Giap’s full technical skill set?', 'What technologies does Giap know?', 'What tools and technologies does Giap use?'],
    answer: `Giap’s resume lists these skills — ${resume.skills.map(group => `${group.label}: ${group.items.join(', ')}`).join('; ')}.`,
    evidenceIds: [resumeId],
    followUp: 'Which part of the stack should we explore?',
  });

  return { updatedAt: new Date().toISOString(), evidence: liveEvidence, faq, context };
}

async function main() {
  await buildResumePage({ root });
  const profile = JSON.parse(await readFile(resolve(root, 'src/data/profile.json'), 'utf8'));
  const resume = JSON.parse(await readFile(resolve(root, 'src/data/resume.json'), 'utf8'));
  const live = await buildContext({ profile, resume });
  const merged = {
    ...profile,
    evidence: [...profile.evidence, ...live.evidence],
    faq: [...profile.faq, ...live.faq],
    context: [...(profile.context ?? []), ...live.context],
  };
  validateProfile(merged);
  const output = resolve(root, 'src/data/live-context.json');
  const temporary = `${output}.tmp`;
  await writeFile(temporary, `${JSON.stringify(live, null, 2)}\n`);
  await rename(temporary, output);
  console.log(JSON.stringify({
    updatedAt: live.updatedAt,
    contextFacts: live.context.length,
    faqAdditions: live.faq.length,
    evidenceAdditions: live.evidence.length,
    resumePage: 'public/resume.html',
  }, null, 2));
}

main().catch(error => {
  console.error('Live context refresh failed; keeping the previous src/data/live-context.json and public/resume.html.', error);
  process.exitCode = 0;
});
