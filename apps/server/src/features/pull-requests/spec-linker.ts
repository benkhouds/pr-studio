import type {
  LinkedSpecRecord,
  PrConversations,
  PullRequestSnapshot,
} from '@pr-studio/contracts';
import type { GitHubGateway } from '../../integrations/github/types.js';
import type { ReviewStore, UpsertAutoSpecInput } from '../../persistence/review-store.js';

interface DiscoveredReference {
  key: string;
  kind: LinkedSpecRecord['kind'];
  title: string;
  url: string | null;
  repoPath: string | null;
  externalId: string | null;
  discoveredFrom: string;
  ghIssue?: { owner: string; repo: string; number: number };
  adoWorkItem?: { org: string; project: string; id: number };
}

export async function discoverAndStoreLinkedSpecs(params: {
  snapshot: PullRequestSnapshot;
  conversations?: PrConversations | null;
  github: GitHubGateway;
  store: ReviewStore;
}): Promise<LinkedSpecRecord[]> {
  const { snapshot, conversations, github, store } = params;
  const scopeKey = `${snapshot.owner}/${snapshot.repo}#${snapshot.number}`;

  const refsByKey = new Map<string, DiscoveredReference>();
  const addRef = (ref: DiscoveredReference) => {
    if (!refsByKey.has(ref.key)) {
      refsByKey.set(ref.key, ref);
    }
  };

  // 1. Scan PR title, branch name, PR description, and conversation comments
  extractReferencesFromText({
    text: `${snapshot.title}\n${snapshot.headRef}\n${snapshot.body}`,
    owner: snapshot.owner,
    repo: snapshot.repo,
    discoveredFrom: `PR #${snapshot.number} description`,
    onRef: addRef,
  });

  if (conversations) {
    for (const comment of conversations.generalComments.slice(0, 15)) {
      extractReferencesFromText({
        text: comment.body,
        owner: snapshot.owner,
        repo: snapshot.repo,
        discoveredFrom: `PR comment by @${comment.author}`,
        onRef: addRef,
      });
    }
  }

  // Also check if PR itself modifies a spec/RFC/ADR markdown file
  for (const file of snapshot.files) {
    if (isSpecRepoPath(file.path)) {
      addRef({
        key: `repo:${file.path}`,
        kind: 'repo-doc',
        title: file.path.split('/').pop() ?? file.path,
        url: `https://github.com/${snapshot.owner}/${snapshot.repo}/blob/${snapshot.headSha}/${file.path}`,
        repoPath: file.path,
        externalId: null,
        discoveredFrom: `Changed file in PR #${snapshot.number}`,
      });
    }
  }

  const results: UpsertAutoSpecInput[] = [];
  const secondHopRefs: DiscoveredReference[] = [];

  // 2. First-hop resolution (GitHub issues, ADO work items, repo docs, external URLs)
  for (const ref of Array.from(refsByKey.values()).slice(0, 10)) {
    const resolved = await resolveSingleRef(ref, snapshot, github);
    results.push(resolved.spec);

    // 1-hop discovery: scan fetched User Story / GitHub Issue / ADO Work Item for linked Tech Spec URLs!
    if (resolved.spec.content) {
      extractReferencesFromText({
        text: resolved.spec.content,
        owner: snapshot.owner,
        repo: snapshot.repo,
        discoveredFrom: `Linked ${ref.kind} (${ref.title})`,
        onRef: (hopRef) => {
          if (!refsByKey.has(hopRef.key)) {
            refsByKey.set(hopRef.key, hopRef);
            secondHopRefs.push(hopRef);
          }
        },
      });
    }
    for (const relUrl of resolved.relatedUrls) {
      extractReferencesFromText({
        text: relUrl,
        owner: snapshot.owner,
        repo: snapshot.repo,
        discoveredFrom: `Relation on ${ref.title}`,
        onRef: (hopRef) => {
          if (!refsByKey.has(hopRef.key)) {
            refsByKey.set(hopRef.key, hopRef);
            secondHopRefs.push(hopRef);
          }
        },
      });
    }
  }

  // 3. Resolve second-hop Tech Specs found inside attached User Stories
  for (const hopRef of secondHopRefs.slice(0, 6)) {
    const resolved = await resolveSingleRef(hopRef, snapshot, github);
    results.push(resolved.spec);
  }

  return store.replaceAutoLinkedSpecs('pr', scopeKey, results);
}

async function resolveSingleRef(
  ref: DiscoveredReference,
  snapshot: PullRequestSnapshot,
  github: GitHubGateway,
): Promise<{ spec: UpsertAutoSpecInput; relatedUrls: string[] }> {
  const now = new Date().toISOString();

  // GitHub Issue resolution via gh
  if (ref.ghIssue && github.getIssue) {
    try {
      const issue = await github.getIssue(ref.ghIssue.owner, ref.ghIssue.repo, ref.ghIssue.number);
      const body = issue.body.trim();
      const criteria = extractAcceptanceCriteria(body);
      return {
        spec: {
          kind: looksLikeSpec(issue.title, body) ? 'tech-spec' : 'github-issue',
          title: `#${issue.number}: ${issue.title}`,
          url: issue.url,
          repoPath: null,
          externalId: `${ref.ghIssue.owner}/${ref.ghIssue.repo}#${issue.number}`,
          discoveredFrom: ref.discoveredFrom,
          contentStatus: body ? 'fetched' : 'link-only',
          summary: body ? body.slice(0, 280).replace(/\s+/g, ' ') : null,
          content: body ? body.slice(0, 12000) : null,
          acceptanceCriteria: criteria,
          fetchedAt: now,
        },
        relatedUrls: [],
      };
    } catch {
      return {
        spec: fallbackSpec(ref, 'link-only'),
        relatedUrls: [],
      };
    }
  }

  // Azure DevOps Work Item resolution (if AZURE_DEVOPS_EXT_PAT is configured in env)
  if (ref.adoWorkItem) {
    const pat = process.env.AZURE_DEVOPS_EXT_PAT;
    if (pat) {
      try {
        const apiUrl = `https://dev.azure.com/${encodeURIComponent(ref.adoWorkItem.org)}/${encodeURIComponent(ref.adoWorkItem.project)}/_apis/wit/workitems/${ref.adoWorkItem.id}?$expand=relations&api-version=7.0`;
        const resp = await fetch(apiUrl, {
          headers: { Authorization: `Bearer ${pat}` },
          signal: AbortSignal.timeout(8000),
        });
        if (resp.ok) {
          const json = (await resp.json()) as {
            fields?: Record<string, unknown>;
            relations?: Array<{ rel?: string; url?: string; attributes?: { name?: string } }>;
          };
          const fields = json.fields ?? {};
          const title = String(fields['System.Title'] ?? ref.title);
          const workItemType = String(fields['System.WorkItemType'] ?? 'Work Item');
          const descHtml = String(fields['System.Description'] ?? '');
          const acHtml = String(fields['Microsoft.VSTS.Common.AcceptanceCriteria'] ?? '');
          const descText = stripHtml(descHtml);
          const acText = stripHtml(acHtml);
          const combined = [descText, acText ? `\nAcceptance Criteria:\n${acText}` : '']
            .filter(Boolean)
            .join('\n')
            .trim();
          const criteria = extractAcceptanceCriteria(acText || combined);
          const relatedUrls = (json.relations ?? [])
            .map((r) => r.url)
            .filter((u): u is string => typeof u === 'string' && /^https?:\/\//i.test(u));

          return {
            spec: {
              kind: /story|feature|epic/i.test(workItemType) ? 'user-story' : 'ado-work-item',
              title: `AB#${ref.adoWorkItem.id} (${workItemType}): ${title}`,
              url: ref.url,
              repoPath: null,
              externalId: `AB#${ref.adoWorkItem.id}`,
              discoveredFrom: ref.discoveredFrom,
              contentStatus: combined ? 'fetched' : 'link-only',
              summary: combined ? combined.slice(0, 280).replace(/\s+/g, ' ') : null,
              content: combined ? combined.slice(0, 12000) : null,
              acceptanceCriteria: criteria,
              fetchedAt: now,
            },
            relatedUrls,
          };
        }
      } catch {
        // Fall back to link-only
      }
    }
    return { spec: fallbackSpec(ref, 'link-only'), relatedUrls: [] };
  }

  // In-repo Markdown spec / RFC / ADR file
  if (ref.repoPath) {
    try {
      const content = await github.getFileContent(
        snapshot.owner,
        snapshot.repo,
        ref.repoPath,
        snapshot.headSha,
      );
      if (content.kind === 'text' && content.content) {
        const text = content.content.trim();
        const heading = text.match(/^#\s+(.+)$/m)?.[1]?.trim();
        return {
          spec: {
            kind: 'tech-spec',
            title: heading || ref.title,
            url: ref.url,
            repoPath: ref.repoPath,
            externalId: null,
            discoveredFrom: ref.discoveredFrom,
            contentStatus: 'fetched',
            summary: text.slice(0, 280).replace(/\s+/g, ' '),
            content: text.slice(0, 15000),
            acceptanceCriteria: extractAcceptanceCriteria(text),
            fetchedAt: now,
          },
          relatedUrls: [],
        };
      }
    } catch {
      // Fall back to link-only
    }
  }

  return { spec: fallbackSpec(ref, 'link-only'), relatedUrls: [] };
}

function fallbackSpec(
  ref: DiscoveredReference,
  status: LinkedSpecRecord['contentStatus'],
): UpsertAutoSpecInput {
  return {
    kind: ref.kind,
    title: ref.title,
    url: ref.url,
    repoPath: ref.repoPath,
    externalId: ref.externalId,
    discoveredFrom: ref.discoveredFrom,
    contentStatus: status,
    summary: null,
    content: null,
    acceptanceCriteria: [],
    fetchedAt: null,
  };
}

export function extractReferencesFromText(params: {
  text: string;
  owner: string;
  repo: string;
  discoveredFrom: string;
  onRef: (ref: DiscoveredReference) => void;
}): void {
  const { text, owner, repo, discoveredFrom, onRef } = params;
  if (!text) return;

  // 1. GitHub issue links: Closes #123 / Fixes #123 / Refs #123 / Story #123
  for (const m of text.matchAll(
    /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?|refs?|story|issue|spec|tracks?)\s*:?\s*#(\d+)\b/gi,
  )) {
    const num = Number(m[1]);
    if (num > 0) {
      onRef({
        key: `gh-issue:${owner}/${repo}#${num}`,
        kind: 'github-issue',
        title: `GitHub Issue #${num}`,
        url: `https://github.com/${owner}/${repo}/issues/${num}`,
        repoPath: null,
        externalId: `${owner}/${repo}#${num}`,
        discoveredFrom,
        ghIssue: { owner, repo, number: num },
      });
    }
  }

  // 2. Full GitHub issue URLs
  for (const m of text.matchAll(
    /https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/issues\/(\d+)/g,
  )) {
    const [, issueOwner, issueRepo, numStr] = m;
    const num = Number(numStr);
    if (issueOwner && issueRepo && num > 0) {
      onRef({
        key: `gh-issue:${issueOwner}/${issueRepo}#${num}`,
        kind: 'github-issue',
        title: `${issueOwner}/${issueRepo}#${num}`,
        url: m[0],
        repoPath: null,
        externalId: `${issueOwner}/${issueRepo}#${num}`,
        discoveredFrom,
        ghIssue: { owner: issueOwner, repo: issueRepo, number: num },
      });
    }
  }

  // 3. Azure DevOps Work Item URLs (modern dev.azure.com & legacy visualstudio.com)
  for (const m of text.matchAll(
    /https:\/\/dev\.azure\.com\/([^/\s]+)\/([^/\s]+)\/_workitems\/edit\/(\d+)/gi,
  )) {
    const [, org, project, idStr] = m;
    const id = Number(idStr);
    if (org && project && id > 0) {
      onRef({
        key: `ado:${org}/${project}#${id}`,
        kind: 'ado-work-item',
        title: `Azure DevOps Work Item #${id}`,
        url: m[0],
        repoPath: null,
        externalId: `AB#${id}`,
        discoveredFrom,
        adoWorkItem: { org, project, id },
      });
    }
  }

  for (const m of text.matchAll(
    /https:\/\/([^.\s]+)\.visualstudio\.com\/(?:DefaultCollection\/)?([^/\s]+)\/_workitems\/edit\/(\d+)/gi,
  )) {
    const [, org, project, idStr] = m;
    const id = Number(idStr);
    if (org && project && id > 0) {
      onRef({
        key: `ado:${org}/${project}#${id}`,
        kind: 'ado-work-item',
        title: `Azure DevOps Work Item #${id}`,
        url: m[0],
        repoPath: null,
        externalId: `AB#${id}`,
        discoveredFrom,
        adoWorkItem: { org, project, id },
      });
    }
  }

  // 4. In-repo Markdown spec/RFC/ADR paths (explicit or GitHub blob URLs)
  for (const m of text.matchAll(
    /https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/blob\/[^/\s]+\/([^\s)#?]+\.md)/gi,
  )) {
    const [, blobOwner, blobRepo, filePath] = m;
    if (blobOwner === owner && blobRepo === repo && filePath && isSpecRepoPath(filePath)) {
      onRef({
        key: `repo:${filePath}`,
        kind: 'tech-spec',
        title: filePath.split('/').pop() ?? filePath,
        url: m[0],
        repoPath: filePath,
        externalId: null,
        discoveredFrom,
      });
    }
  }

  for (const m of text.matchAll(
    /(?:^|[\s`("'])((?:docs?|specs?|rfcs?|adrs?|architecture)\/[A-Za-z0-9_./-]+\.md)\b/gim,
  )) {
    const filePath = m[1];
    if (filePath) {
      onRef({
        key: `repo:${filePath}`,
        kind: 'tech-spec',
        title: filePath.split('/').pop() ?? filePath,
        url: null,
        repoPath: filePath,
        externalId: null,
        discoveredFrom,
      });
    }
  }

  // 5. External Tech Spec / User Story / Design Doc URLs (Notion, Confluence, Google Docs, Linear, Jira, Figma, or labeled URLs)
  const urlRe = /https?:\/\/[^\s)>"'\]`]+/gi;
  for (const m of text.matchAll(urlRe)) {
    const url = m[0].replace(/[.,;]+$/, '');
    if (
      /github\.com\/[^/]+\/[^/]+\/(issues|pull|commit|blob)\//i.test(url) ||
      /_workitems\/edit\/\d+/i.test(url)
    ) {
      continue;
    }

    const startIdx = Math.max(0, (m.index ?? 0) - 70);
    const surrounding = text.slice(startIdx, (m.index ?? 0) + url.length + 30).toLowerCase();

    const kind = classifyExternalSpecUrl(url, surrounding);
    if (!kind) continue;

    onRef({
      key: `url:${url}`,
      kind,
      title: inferUrlTitle(url, kind),
      url,
      repoPath: null,
      externalId: extractTicketKeyFromUrl(url),
      discoveredFrom,
    });
  }
}

export function extractAcceptanceCriteria(text: string): string[] {
  const criteria: string[] = [];
  const seen = new Set<string>();

  const push = (item: string) => {
    const cleaned = item.replace(/\s+/g, ' ').trim();
    if (cleaned.length < 6 || cleaned.length > 260) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key) || criteria.length >= 15) return;
    seen.add(key);
    criteria.push(cleaned);
  };

  // Markdown task checkboxes: - [ ] ... or - [x] ...
  for (const m of text.matchAll(/^\s*[-*]\s*\[[ xX]\]\s+(.+)$/gm)) {
    if (m[1]) push(m[1]);
  }

  // Lines inside an "Acceptance Criteria" or "Requirements" section
  const sectionMatch = text.match(
    /(?:^|\n)#*\s*(?:acceptance criteria|requirements|functional requirements|spec goals|goals)\s*:?\s*\n([\s\S]{1,2500}?)(?=\n#+\s|\n\n\n|$)/i,
  );
  if (sectionMatch?.[1]) {
    for (const line of sectionMatch[1].split(/\r?\n/)) {
      const bullet = line.match(/^\s*(?:[-*+]|\d+[.)])\s+(.+)$/);
      if (bullet?.[1]) push(bullet[1]);
    }
  }

  return criteria;
}

function isSpecRepoPath(filePath: string): boolean {
  return /(^|\/)(docs?|specs?|rfcs?|adrs?|architecture)\/.*\.md$/i.test(filePath) ||
    /(spec|rfc|adr|design|prd)[^/]*\.md$/i.test(filePath);
}

function looksLikeSpec(title: string, body: string): boolean {
  const sample = `${title}\n${body.slice(0, 400)}`.toLowerCase();
  return /\b(tech spec|technical spec|rfc|adr|design doc|architecture spec|prd)\b/.test(sample);
}

function classifyExternalSpecUrl(
  url: string,
  surroundingLower: string,
): LinkedSpecRecord['kind'] | null {
  const lower = url.toLowerCase();
  if (lower.includes('notion.so') || lower.includes('notion.site')) return 'tech-spec';
  if (lower.includes('atlassian.net/wiki') || lower.includes('confluence')) return 'tech-spec';
  if (lower.includes('docs.google.com/document')) return 'tech-spec';
  if (lower.includes('atlassian.net/browse/') || lower.includes('linear.app/')) return 'user-story';
  if (lower.includes('figma.com/')) return 'external-doc';
  if (
    /\b(tech[\s-]?spec|spec|rfc|adr|design[\s-]?doc|prd|user[\s-]?story|story|ticket)\b/.test(
      surroundingLower,
    )
  ) {
    return /story|ticket/.test(surroundingLower) ? 'user-story' : 'tech-spec';
  }
  return null;
}

function inferUrlTitle(url: string, kind: LinkedSpecRecord['kind']): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, '');
    const lastSeg = parsed.pathname.split('/').filter(Boolean).pop();
    if (host.includes('notion')) return `Notion Spec (${lastSeg?.slice(0, 32) ?? 'doc'})`;
    if (host.includes('atlassian.net') && parsed.pathname.includes('/browse/')) {
      return `Jira ${lastSeg ?? 'Ticket'}`;
    }
    if (host.includes('atlassian.net') || host.includes('confluence')) {
      return `Confluence Spec (${lastSeg?.slice(0, 32) ?? 'page'})`;
    }
    if (host.includes('docs.google.com')) return 'Google Doc Tech Spec';
    if (host.includes('linear.app')) return `Linear Issue (${lastSeg ?? 'item'})`;
    if (host.includes('figma.com')) return `Figma Design (${lastSeg?.slice(0, 28) ?? 'file'})`;
    return `${kind === 'user-story' ? 'User Story' : 'Tech Spec'} (${host})`;
  } catch {
    return 'Linked Spec';
  }
}

function extractTicketKeyFromUrl(url: string): string | null {
  const match = url.match(/\b([A-Z]{2,10}-\d+)\b/);
  return match?.[1] ?? null;
}

function stripHtml(html: string): string {
  if (!html) return '';
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
