import type {
  CreateStackInput,
  DiscoveredStack,
  PrStack,
  PullRequestSnapshot,
  StackAnalysis,
  StackEntryAnalysis,
  UpdateStackInput,
} from '@pr-studio/contracts';
import type { GitHubGateway } from '../../integrations/github/types.js';
import type { ReviewStore } from '../../persistence/review-store.js';
import { PersistentCache, prCacheKey } from '../../persistence/cache.js';
import type { PullRequestService } from '../pull-requests/service.js';

export class StackService {
  private readonly cache: PersistentCache;

  constructor(
    private readonly github: GitHubGateway,
    private readonly store: ReviewStore,
    private readonly prService: PullRequestService,
  ) {
    this.cache = new PersistentCache(store);
  }

  listStacks(): PrStack[] {
    return this.store.listStacks();
  }

  getStack(stackId: string): PrStack | null {
    return this.store.getStack(stackId);
  }

  createStack(input: CreateStackInput): PrStack {
    return this.store.createStack(input);
  }

  updateStack(stackId: string, input: UpdateStackInput): PrStack | null {
    return this.store.updateStack(stackId, input);
  }

  deleteStack(stackId: string): boolean {
    return this.store.deleteStack(stackId);
  }

  async discoverStack(owner: string, repo: string, prNumber: number, refresh = false): Promise<DiscoveredStack> {
    const key = prCacheKey(owner, repo, prNumber);
    const old = this.store.getCache<DiscoveredStack>('stack-discovery', key);
    if (refresh && old) {
      for (const pr of old.prs) this.store.deleteCache('stack-discovery', prCacheKey(owner, repo, pr.number));
    }
    return this.cache.load('stack-discovery', key, (stack) => stack.prs.map((pr) => prCacheKey(owner, repo, pr.number)), null,
      () => this.discoverUncached(owner, repo, prNumber, refresh), refresh);
  }

  private async discoverUncached(owner: string, repo: string, prNumber: number, refresh: boolean): Promise<DiscoveredStack> {
    if (!this.github.getStackNeighbors) {
      throw new Error('Stack discovery is unavailable for this GitHub connection.');
    }
    const epoch = this.store.getCacheEpoch();
    const snapshots = new Map<number, PullRequestSnapshot>();
    const parents = new Map<number, Set<number>>();
    const queue = [prNumber];
    const scheduled = new Set(queue);
    while (queue.length > 0) {
      const batch = queue.splice(0, 4);
      const results = await Promise.all(batch.map(async (number) => {
        const snapshot = await this.prService.loadPullRequestSnapshot(owner, repo, number, { forceRefresh: refresh });
        const neighbors = await this.github.getStackNeighbors!(owner, repo, snapshot);
        return { number, snapshot, neighbors };
      }));
      for (const { number, snapshot, neighbors } of results) {
      snapshots.set(number, snapshot);
      const parentSet = parents.get(number) ?? new Set<number>();
      for (const parent of neighbors.parents) parentSet.add(parent);
      parents.set(number, parentSet);
      for (const child of neighbors.children) {
        const childParents = parents.get(child) ?? new Set<number>();
        childParents.add(number);
        parents.set(child, childParents);
      }
      for (const related of [...neighbors.parents, ...neighbors.children]) {
        if (scheduled.has(related)) continue;
        if (scheduled.size >= 20) {
          throw new Error('The discovered stack exceeds the 20 PR limit; no partial stack was saved.');
        }
        scheduled.add(related);
        queue.push(related);
      }
      }
    }

    const ordered: number[] = [];
    const visited = new Set<number>();
    const visiting = new Set<number>();
    let hasCycle = false;
    const visit = (number: number) => {
      if (visited.has(number)) return;
      if (visiting.has(number)) {
        hasCycle = true;
        return;
      }
      visiting.add(number);
      for (const parent of [...(parents.get(number) ?? [])].sort((a, b) => a - b)) {
        if (snapshots.has(parent)) visit(parent);
      }
      visiting.delete(number);
      visited.add(number);
      ordered.push(number);
    };
    for (const number of [...snapshots.keys()].sort((a, b) => a - b)) visit(number);

    const stack: DiscoveredStack = {
      owner,
      repo,
      prs: ordered.map((number) => {
        const snapshot = snapshots.get(number)!;
        return {
          number,
          title: snapshot.title,
          state: snapshot.state,
          baseRef: snapshot.baseRef,
          headRef: snapshot.headRef,
          dependsOn: [...(parents.get(number) ?? [])].filter((parent) => snapshots.has(parent)).sort((a, b) => a - b),
        };
      }),
      warnings: hasCycle ? ['A cycle was found in the PR dependencies; a combined recap cannot be generated.'] : [],
    };
    const keys = stack.prs.map((pr) => prCacheKey(owner, repo, pr.number));
    for (const key of keys) {
      this.store.setCache('stack-discovery', key, stack, keys, null, epoch);
    }
    return stack;
  }

  async prepareDiscoveredStack(owner: string, repo: string, prNumber: number): Promise<PrStack> {
    const discovered = await this.discoverStack(owner, repo, prNumber);
    if (discovered.prs.length < 2) throw new Error('No related stacked or continuation PRs were found.');
    if (discovered.warnings.length > 0) throw new Error(discovered.warnings.join(' '));
    const orderedPrNumbers = discovered.prs.map((pr) => pr.number);
    const existing = this.store.listStacks().find((stack) =>
      stack.owner.toLowerCase() === owner.toLowerCase() &&
      stack.repo.toLowerCase() === repo.toLowerCase() &&
      JSON.stringify(stack.orderedPrNumbers) === JSON.stringify(orderedPrNumbers),
    );
    if (existing) return existing;
    return this.store.createStack({
      owner,
      repo,
      name: `Discovered stack (${orderedPrNumbers.map((n) => `#${n}`).join(' → ')})`.slice(0, 120),
      orderedPrNumbers,
      notes: `Dependencies: ${discovered.prs.map((pr) => `#${pr.number} depends on ${pr.dependsOn.map((n) => `#${n}`).join(', ') || 'none'}`).join('; ')}`,
    });
  }

  async analyzeStack(
    stackId: string,
    options?: { forceRefresh?: boolean },
  ): Promise<{ analysis: StackAnalysis; snapshots: PullRequestSnapshot[] }> {
    const stack = this.store.getStack(stackId);
    if (!stack) {
      throw new Error(`Stack "${stackId}" not found.`);
    }

    const snapshots = await Promise.all(
      stack.orderedPrNumbers.map((prNum) =>
        this.prService.loadPullRequestSnapshot(stack.owner, stack.repo, prNum, {
          forceRefresh: options?.forceRefresh,
        }),
      ),
    );

    const analysis = await analyzeOrderedSnapshots(stack, snapshots, this.github);
    return { analysis, snapshots };
  }
}

export async function analyzeOrderedSnapshots(
  stack: PrStack,
  snapshots: PullRequestSnapshot[],
  github: Pick<GitHubGateway, 'compareCommits'>,
): Promise<StackAnalysis> {
  const byNumber = new Map<number, PullRequestSnapshot>();
  const byHeadRef = new Map<string, PullRequestSnapshot>();
  for (const snap of snapshots) {
    byNumber.set(snap.number, snap);
    byHeadRef.set(snap.headRef, snap);
  }

  // Build parent graph from baseRef -> headRef matches within the stack
  const parentOf = new Map<number, number | null>();
  for (const snap of snapshots) {
    const parent = byHeadRef.get(snap.baseRef);
    parentOf.set(snap.number, parent && parent.number !== snap.number ? parent.number : null);
  }

  // Detect cycles via DFS
  const cycleNodes = detectCycleNodes(parentOf);
  const hasCycle = cycleNodes.size > 0;
  const warnings: string[] = [];
  if (hasCycle) {
    warnings.push(
      `Dependency cycle detected among PRs: ${Array.from(cycleNodes)
        .map((n) => `#${n}`)
        .join(', ')}. Combined diff disabled until order/branches are fixed.`,
    );
  }

  const suggestedOrder = computeSuggestedOrder(snapshots, parentOf, hasCycle);

  // Track files & blob SHAs introduced by earlier PRs in the user's explicit order
  const seenFileBlobByPath = new Map<string, { prNumber: number; blobSha: string | null; patch: string | null }>();
  const entries: StackEntryAnalysis[] = [];
  let canComputeCombinedDiff = !hasCycle;

  for (let i = 0; i < snapshots.length; i += 1) {
    const snap = snapshots[i]!;
    const suggestedParentPrNumber = parentOf.get(snap.number) ?? null;

    let dependencyStatus: StackEntryAnalysis['dependencyStatus'] = 'ok';
    if (cycleNodes.has(snap.number)) {
      dependencyStatus = 'cycle';
    } else if (i > 0 && suggestedParentPrNumber === null && !isDefaultBaseBranch(snap.baseRef)) {
      dependencyStatus = 'missing_parent';
      warnings.push(
        `PR #${snap.number} targets branch "${snap.baseRef}" which is not included as an earlier PR in this stack.`,
      );
    }

    // Determine introduced vs inherited files cleanly without double-counting inherited commits
    const introducedFiles: string[] = [];
    const inheritedFiles: string[] = [];

    const prevSnap = i > 0 ? snapshots[i - 1]! : null;
    let usedIncrementalCompare = false;

    if (prevSnap && !hasCycle && isAncestor(prevSnap.number, snap.number, parentOf)) {
      try {
        const cmp = await github.compareCommits(
          stack.owner,
          stack.repo,
          prevSnap.headSha,
          snap.headSha,
        );
        if (cmp.status !== 'ahead' && cmp.status !== 'identical') {
          dependencyStatus = 'divergent';
          canComputeCombinedDiff = false;
          warnings.push(
            `PR #${snap.number} (${snap.headSha.slice(0, 8)}) has diverged from PR #${prevSnap.number} (${prevSnap.headSha.slice(0, 8)}). Showing per-PR attribution instead of a merged combined diff.`,
          );
        } else {
          usedIncrementalCompare = true;
          const incrementalSet = new Set(cmp.files.map((f) => f.filename));
          for (const file of snap.files) {
            if (incrementalSet.has(file.path)) {
              introducedFiles.push(file.path);
            } else {
              inheritedFiles.push(file.path);
            }
          }
        }
      } catch {
        // Fallback cleanly to blob-SHA / patch comparison against earlier stack PRs
      }
    }

    if (!usedIncrementalCompare) {
      for (const file of snap.files) {
        const earlier = seenFileBlobByPath.get(file.path);
        const isIdenticalInherited =
          earlier !== undefined &&
          isAncestor(earlier.prNumber, snap.number, parentOf) &&
          ((earlier.blobSha !== null && file.blobSha !== null && earlier.blobSha === file.blobSha) ||
            (earlier.patch !== null && file.patch !== null && earlier.patch === file.patch));

        if (isIdenticalInherited) {
          inheritedFiles.push(file.path);
        } else {
          introducedFiles.push(file.path);
        }
      }
    }

    for (const file of snap.files) {
      seenFileBlobByPath.set(file.path, {
        prNumber: snap.number,
        blobSha: file.blobSha,
        patch: file.patch,
      });
    }

    entries.push({
      prNumber: snap.number,
      title: snap.title,
      state: snap.state,
      baseRef: snap.baseRef,
      headRef: snap.headRef,
      baseSha: snap.baseSha,
      mergeBaseSha: snap.mergeBaseSha,
      headSha: snap.headSha,
      snapshotId: snap.snapshotId,
      suggestedParentPrNumber,
      dependencyStatus,
      introducedFiles,
      inheritedFiles,
      totalChangedFiles: snap.files.length,
    });
  }

  return {
    stack,
    entries,
    suggestedOrder,
    hasCycle,
    warnings,
    canComputeCombinedDiff,
  };
}

function isAncestor(ancestor: number, descendant: number, parentOf: Map<number, number | null>): boolean {
  const visited = new Set<number>();
  let current = parentOf.get(descendant) ?? null;
  while (current !== null && !visited.has(current)) {
    if (current === ancestor) return true;
    visited.add(current);
    current = parentOf.get(current) ?? null;
  }
  return false;
}

function detectCycleNodes(parentOf: Map<number, number | null>): Set<number> {
  const cycleNodes = new Set<number>();
  for (const start of parentOf.keys()) {
    const visited = new Set<number>();
    let cur: number | null | undefined = start;
    while (cur !== null && cur !== undefined) {
      if (visited.has(cur)) {
        for (const v of visited) {
          cycleNodes.add(v);
        }
        break;
      }
      visited.add(cur);
      cur = parentOf.get(cur) ?? null;
    }
  }
  return cycleNodes;
}

function computeSuggestedOrder(
  snapshots: PullRequestSnapshot[],
  parentOf: Map<number, number | null>,
  hasCycle: boolean,
): number[] {
  if (hasCycle) {
    return snapshots.map((s) => s.number);
  }
  const ordered: number[] = [];
  const added = new Set<number>();

  const visit = (prNum: number) => {
    if (added.has(prNum)) return;
    const parent = parentOf.get(prNum);
    if (parent !== null && parent !== undefined) {
      visit(parent);
    }
    added.add(prNum);
    ordered.push(prNum);
  };

  for (const snap of snapshots) {
    visit(snap.number);
  }
  return ordered;
}

function isDefaultBaseBranch(ref: string): boolean {
  return ref === 'main' || ref === 'master' || ref === 'develop' || ref === 'dev' || ref === 'prod';
}
