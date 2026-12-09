import type {
  AiConfig,
  AiProviderKind,
  ComplexityFactor,
  ComplexityTier,
  ModelOptimizationSuggestion,
  ModelRoutingTier,
  PrComplexityScore,
  PrKind,
  PullRequestSnapshot,
  ReasoningEffort,
  StackAnalysis,
  StackComplexityScore,
} from '@pr-studio/contracts';

const SECRET_FILE_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /(^|\/)\.env(\..+)?$/i, reason: 'Excluded potential environment/secret file' },
  { re: /\.(pem|key|p12|pfx|jks|keystore)$/i, reason: 'Excluded cryptographic key/certificate file' },
  {
    re: /(^|\/)(id_rsa|id_ed25519|secrets?\.(json|ya?ml|toml)|credentials\.(json|ya?ml))$/i,
    reason: 'Excluded potential credentials file',
  },
];

const TRANSLATION_FILE_PATTERNS: RegExp[] = [
  /(^|\/)(locales?|i18n|l10n|translations?|localization(?:[-_][a-z0-9_-]+)?|lang|langs|nls)\/.*\.(json|ya?ml|xml|resx|properties|strings)$/i,
  /(^|\/)(locales?|i18n|l10n|translations?|localization(?:[-_][a-z0-9_-]+)?|lang|langs|nls)\/([a-z]{2}([_-][a-zA-Z0-9]{2,4})?|messages|strings|translations)\.(ts|js)$/i,
  /\.(po|pot|mo|xlf|xliff|arb|strings|stringsdict|tmx)$/i,
  /(^|\/)messages([._-][a-z]{2,3}([_-][a-z0-9]{2,4})?)?\.(json|ya?ml|properties)$/i,
  /(^|\/)[a-z]{2}([_-][A-Z]{2})?\.(json|ya?ml)$/i,
  /\.resources\.[a-z]{2}(-[A-Z]{2})?\.resx$/i,
];

const BINARY_ASSET_PATTERN =
  /\.(png|jpe?g|gif|webp|ico|bmp|tiff|pdf|zip|tar|gz|woff2?|ttf|eot|otf|mp4|mov|webm|mp3|wav|exe|dll|so|dylib|jar|wasm)$/i;

const HIGH_RISK_PATH_RULES: Array<{ re: RegExp; label: string; weight: number }> = [
  { re: /(^|\/)(migrations?|alembic|flyway|prisma\/migrations)|\.(sql)$/i, label: 'Database schema / migration', weight: 9 },
  { re: /(^|\/)(auth|oauth|jwt|rbac|acl|security|crypto|permissions?|session|middleware)/i, label: 'Auth / security boundary', weight: 9 },
  { re: /(^|\/)(billing|payment|checkout|invoice|ledger|stripe|subscription)/i, label: 'Billing / financial flow', weight: 8 },
  { re: /(^|\/)(contracts?|schemas?|proto|openapi|graphql|public-api)/i, label: 'Shared API / contract schema', weight: 6 },
  { re: /(^|\/)(queue|worker|job|cron|lock|mutex|transaction|cache|sync)/i, label: 'Concurrency / async state', weight: 6 },
  { re: /(^|\/)(dockerfile|terraform|helm|k8s|\.github\/workflows)/i, label: 'Deployment / CI pipeline', weight: 5 },
];

export function matchSecretFile(filePath: string): string | null {
  for (const rule of SECRET_FILE_PATTERNS) {
    if (rule.re.test(filePath)) return rule.reason;
  }
  return null;
}

export function isTranslationFile(filePath: string): boolean {
  return TRANSLATION_FILE_PATTERNS.some((re) => re.test(filePath));
}

export function isBinaryAssetFile(filePath: string): boolean {
  return BINARY_ASSET_PATTERN.test(filePath);
}

export function classifyLayer(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (
    /(^|\/)(__tests__|tests?|spec|e2e)\//i.test(lower) ||
    /\.(test|spec)\.[a-z0-9]+$/i.test(lower)
  ) {
    return 'Tests & QA';
  }
  if (/\.md$|^docs\//i.test(lower)) {
    return 'Documentation';
  }
  if (
    /(^|\/)(package\.json|tsconfig|vite\.config|webpack|dockerfile|\.github\/|eslint|prettier|Makefile|terraform|helm)/i.test(
      lower,
    ) ||
    /\.(yml|yaml|toml|ini|json)$/i.test(lower)
  ) {
    return 'Config & Build';
  }
  if (
    /(^|\/)(migrations?|db|database|persistence|repositories|models?|schema|prisma|sql)/i.test(
      lower,
    )
  ) {
    return 'Data & Persistence';
  }
  if (
    /(^|\/)(components?|views?|pages?|ui|web|frontend|styles?|hooks?|layouts?)\//i.test(lower) ||
    /\.(tsx|jsx|css|scss|vue|svelte)$/i.test(lower)
  ) {
    return 'UI & Presentation';
  }
  if (/(^|\/)(routes?|controllers?|api|handlers?|endpoints?|graphql|rpc)\//i.test(lower)) {
    return 'API & Transport';
  }
  if (/(^|\/)(integrations?|adapters?|clients?|gateways?|providers?)\//i.test(lower)) {
    return 'External Integrations';
  }
  if (/(^|\/)(contracts?|types?|shared|core|domain|services?|use-?cases?|features?)\//i.test(lower)) {
    return 'Domain & Services';
  }
  return 'Application Modules';
}

export function classifyPrKind(snapshot: PullRequestSnapshot): PrKind {
  const text = `${snapshot.title} ${snapshot.headRef} ${snapshot.body.slice(0, 600)}`.toLowerCase();
  const isBug =
    /\b(fix|fixes|fixed|bug|bugfix|hotfix|patch|regression|crash|error|defect|broken|null|npe)\b/.test(
      text,
    ) || /^(fix|bug|bugfix|hotfix)\//i.test(snapshot.headRef);
  const isFeature =
    /\b(feat|feature|add|implement|introduce|support|new|enable|epic|story)\b/.test(text) ||
    /^(feat|feature)\//i.test(snapshot.headRef);
  const isRefactor =
    /\b(refactor|cleanup|clean up|rename|extract|simplify|restructure|dedupe|modernize)\b/.test(
      text,
    ) || /^refactor\//i.test(snapshot.headRef);
  const isChore =
    /\b(chore|deps|bump|ci|docs|lint|format|release|version)\b/.test(text) ||
    /^(chore|docs|ci|deps)\//i.test(snapshot.headRef);

  if (isBug && !isFeature) return 'bugfix';
  if (isFeature && !isBug) return 'feature';
  if (isRefactor && !isFeature && !isBug) return 'refactor';
  if (isChore && !isFeature && !isBug) return 'chore';
  if (isBug && isFeature) return 'mixed';

  // Fallback by file diff shape
  const totalChurn = snapshot.additions + snapshot.deletions;
  if (totalChurn > 0 && snapshot.additions / totalChurn > 0.72 && snapshot.files.length >= 3) {
    return 'feature';
  }
  if (snapshot.files.length <= 3 && totalChurn <= 120) {
    return 'bugfix';
  }
  return 'mixed';
}

export function scorePrComplexity(
  snapshot: PullRequestSnapshot,
  aiConfig?: AiConfig,
): PrComplexityScore {
  let excludedTranslationCount = 0;
  let functionalFileCount = 0;
  let functionalAdditions = 0;
  let functionalDeletions = 0;
  let patchChars = 0;
  let branchingHits = 0;
  let maxSingleFileChurn = 0;

  const layers = new Set<string>();
  const riskFlags = new Set<string>();
  let riskScore = 0;
  let hasTests = false;

  for (const file of snapshot.files) {
    if (isTranslationFile(file.path)) {
      excludedTranslationCount += 1;
      continue;
    }
    if (matchSecretFile(file.path) || isBinaryAssetFile(file.path)) {
      continue;
    }

    functionalFileCount += 1;
    functionalAdditions += file.additions;
    functionalDeletions += file.deletions;
    const churn = file.additions + file.deletions;
    if (churn > maxSingleFileChurn) maxSingleFileChurn = churn;

    const layer = classifyLayer(file.path);
    layers.add(layer);
    if (layer === 'Tests & QA') hasTests = true;

    for (const rule of HIGH_RISK_PATH_RULES) {
      if (rule.re.test(file.path) && !riskFlags.has(rule.label)) {
        riskFlags.add(rule.label);
        riskScore += rule.weight;
      }
    }

    if (file.patch) {
      patchChars += file.patch.length;
      branchingHits += countLogicDensityHits(file.patch);
    }
  }

  const totalFunctionalLoc = functionalAdditions + functionalDeletions;

  // Factor 1: Functional Diff Volume (0..30)
  const locPart = Math.min(20, Math.round((Math.log2(totalFunctionalLoc + 1) / Math.log2(1200)) * 20));
  const filePart = Math.min(10, Math.round((Math.min(functionalFileCount, 25) / 25) * 10));
  const volumeScore = Math.min(30, locPart + filePart);

  // Factor 2: Architectural Layer Spread (0..25)
  const nonDocLayers = Array.from(layers).filter((l) => l !== 'Documentation').length;
  const layerScore = Math.min(25, nonDocLayers * 5);

  // Factor 3: Sensitive / High-Risk Surface (0..25)
  const cappedRiskScore = Math.min(25, riskScore);

  // Factor 4: Branching & State Logic Density (0..10)
  const logicScore = Math.min(10, Math.round((Math.min(branchingHits, 45) / 45) * 10));

  // Factor 5: Verification & Large-File Risk (0..10)
  let verificationScore = 0;
  if (!hasTests && totalFunctionalLoc >= 50) {
    verificationScore += 5;
    riskFlags.add('No test changes detected for functional diff');
  }
  if (maxSingleFileChurn >= 300) {
    verificationScore += 5;
    riskFlags.add(`Large single-file diff (${maxSingleFileChurn} LOC)`);
  } else if (maxSingleFileChurn >= 150) {
    verificationScore += 2;
  }
  verificationScore = Math.min(10, verificationScore);

  const score = Math.max(
    1,
    Math.min(100, volumeScore + layerScore + cappedRiskScore + logicScore + verificationScore),
  );
  const tier = scoreToTier(score);
  const prKind = classifyPrKind(snapshot);
  const estimatedPromptTokens = Math.max(
    600,
    Math.round((patchChars + snapshot.body.length + 3500) / 3.8),
  );

  const factors: ComplexityFactor[] = [
    {
      label: 'Functional volume',
      score: volumeScore,
      maxScore: 30,
      detail: `${functionalFileCount} functional file(s), +${functionalAdditions}/-${functionalDeletions} LOC`,
    },
    {
      label: 'Architectural spread',
      score: layerScore,
      maxScore: 25,
      detail: `${nonDocLayers} active layer(s): ${Array.from(layers).slice(0, 4).join(', ') || 'none'}`,
    },
    {
      label: 'High-risk zones',
      score: cappedRiskScore,
      maxScore: 25,
      detail: riskFlags.size > 0 ? Array.from(riskFlags).slice(0, 3).join('; ') : 'No sensitive zones flagged',
    },
    {
      label: 'Logic density',
      score: logicScore,
      maxScore: 10,
      detail: `${branchingHits} control-flow / async / error transitions in hunks`,
    },
    {
      label: 'Test & file risk',
      score: verificationScore,
      maxScore: 10,
      detail: hasTests ? 'Includes test updates' : 'No tests touched',
    },
  ];

  const optimization = buildOptimizationSuggestion({
    score,
    tier,
    prKind,
    estimatedPromptTokens,
    aiConfig,
    isStack: false,
  });

  return {
    scopeKind: 'pr',
    scopeKey: `${snapshot.owner}/${snapshot.repo}#${snapshot.number}`,
    score,
    tier,
    prKind,
    functionalFileCount,
    excludedTranslationCount,
    functionalAdditions,
    functionalDeletions,
    layerCount: layers.size,
    hasTests,
    riskFlags: Array.from(riskFlags),
    factors,
    estimatedPromptTokens,
    optimization,
  };
}

export function scoreStackComplexity(
  analysis: StackAnalysis,
  snapshots: PullRequestSnapshot[],
  aiConfig?: AiConfig,
): StackComplexityScore {
  const perPrScores = snapshots.map((snap) => {
    const prScore = scorePrComplexity(snap, aiConfig);
    return {
      prNumber: snap.number,
      title: snap.title,
      score: prScore.score,
      tier: prScore.tier,
      prKind: prScore.prKind,
      full: prScore,
    };
  });

  const inheritedByPr = new Map<number, Set<string>>();
  for (const entry of analysis.entries) {
    inheritedByPr.set(entry.prNumber, new Set(entry.inheritedFiles));
  }

  const fileTouchCount = new Map<string, number>();
  const uniqueFunctionalFiles = new Set<string>();
  const layers = new Set<string>();
  const riskFlags = new Set<string>();
  let netFunctionalAdditions = 0;
  let netFunctionalDeletions = 0;
  let netPatchChars = 0;

  for (const snap of snapshots) {
    const inherited = inheritedByPr.get(snap.number) ?? new Set<string>();
    for (const file of snap.files) {
      if (isTranslationFile(file.path) || matchSecretFile(file.path) || isBinaryAssetFile(file.path)) {
        continue;
      }
      if (inherited.has(file.path)) {
        continue;
      }
      uniqueFunctionalFiles.add(file.path);
      fileTouchCount.set(file.path, (fileTouchCount.get(file.path) ?? 0) + 1);
      netFunctionalAdditions += file.additions;
      netFunctionalDeletions += file.deletions;
      netPatchChars += file.patch?.length ?? 0;
      layers.add(classifyLayer(file.path));

      for (const rule of HIGH_RISK_PATH_RULES) {
        if (rule.re.test(file.path)) riskFlags.add(rule.label);
      }
    }
  }

  const crossPrHotspotFiles = Array.from(fileTouchCount.entries())
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .map(([filePath]) => filePath);

  const hasDivergenceOrCycle = analysis.hasCycle || !analysis.canComputeCombinedDiff;
  if (hasDivergenceOrCycle) {
    riskFlags.add('Stack has divergent ancestry or dependency cycle');
  }
  if (crossPrHotspotFiles.length > 0) {
    riskFlags.add(`${crossPrHotspotFiles.length} hotspot file(s) modified across multiple PRs`);
  }

  const netLoc = netFunctionalAdditions + netFunctionalDeletions;
  const maxPrScore = perPrScores.reduce((m, s) => Math.max(m, s.score), 0);

  // Stack factors (0..100)
  const volumeScore = Math.min(
    30,
    Math.round((Math.log2(netLoc + 1) / Math.log2(2400)) * 20) +
      Math.min(10, Math.round((Math.min(uniqueFunctionalFiles.size, 35) / 35) * 10)),
  );
  const depthScore = Math.min(20, snapshots.length * 4);
  const overlapScore = Math.min(15, crossPrHotspotFiles.length * 4);
  const layerScore = Math.min(20, layers.size * 4);
  const riskPenalty = Math.min(
    15,
    (hasDivergenceOrCycle ? 9 : 0) + Math.min(6, riskFlags.size * 2),
  );

  const rawScore = volumeScore + depthScore + overlapScore + layerScore + riskPenalty;
  const score = Math.max(maxPrScore, Math.min(100, rawScore));
  const tier = scoreToTier(score);
  const estimatedPromptTokens = Math.max(1200, Math.round((netPatchChars + snapshots.length * 2500) / 3.8));

  const factors: ComplexityFactor[] = [
    {
      label: 'Net stack volume',
      score: volumeScore,
      maxScore: 30,
      detail: `${uniqueFunctionalFiles.size} unique functional file(s), +${netFunctionalAdditions}/-${netFunctionalDeletions} net LOC`,
    },
    {
      label: 'Stack depth',
      score: depthScore,
      maxScore: 20,
      detail: `${snapshots.length} ordered PR(s) in stack`,
    },
    {
      label: 'Cross-PR overlap',
      score: overlapScore,
      maxScore: 15,
      detail:
        crossPrHotspotFiles.length > 0
          ? `${crossPrHotspotFiles.length} file(s) edited in multiple PRs`
          : 'Clean file isolation across PRs',
    },
    {
      label: 'Combined layer span',
      score: layerScore,
      maxScore: 20,
      detail: `${layers.size} layer(s) touched across stack`,
    },
    {
      label: 'Ancestry & risk',
      score: riskPenalty,
      maxScore: 15,
      detail: hasDivergenceOrCycle ? 'Divergent/cyclic ancestry detected' : 'Linear stack ancestry',
    },
  ];

  const optimization = buildOptimizationSuggestion({
    score,
    tier,
    prKind: 'feature',
    estimatedPromptTokens,
    aiConfig,
    isStack: true,
  });

  return {
    scopeKind: 'stack',
    scopeKey: analysis.stack.id,
    score,
    tier,
    prCount: snapshots.length,
    uniqueFunctionalFiles: uniqueFunctionalFiles.size,
    netFunctionalAdditions,
    netFunctionalDeletions,
    crossPrHotspotFiles,
    layerCount: layers.size,
    hasDivergenceOrCycle,
    riskFlags: Array.from(riskFlags),
    factors,
    perPrScores: perPrScores.map(({ prNumber, title, score: s, tier: t, prKind }) => ({
      prNumber,
      title,
      score: s,
      tier: t,
      prKind,
    })),
    estimatedPromptTokens,
    optimization,
  };
}

export function estimatePrSummaryMetrics(input: {
  additions?: number;
  deletions?: number;
  changedFiles?: number;
  draft?: boolean;
}): {
  complexityScore: number;
  complexityTier: ComplexityTier;
  estimatedReviewMinutes: number;
} {
  const additions = Math.max(0, input.additions ?? 0);
  const deletions = Math.max(0, input.deletions ?? 0);
  const changedFiles = Math.max(0, input.changedFiles ?? 0);
  const totalLoc = additions + deletions;

  // Lightweight complexity score (1..100) calibrated to match full snapshot tiers
  const locPart = Math.min(36, Math.round((Math.log2(totalLoc + 1) / Math.log2(1400)) * 36));
  const filePart = Math.min(34, Math.round((Math.min(changedFiles, 35) / 35) * 34));
  const sizeBonus = totalLoc > 1200 ? 22 : totalLoc > 500 ? 11 : 0;
  const score = Math.max(5, Math.min(98, locPart + filePart + sizeBonus));
  const complexityTier = scoreToTier(score);

  // Realistic human review estimate (~25-35 LOC/min + ~1 min per file, bounded 2..90 min)
  const rawMinutes = Math.round(2 + totalLoc / 35 + changedFiles * 0.85);
  const estimatedReviewMinutes = Math.max(2, Math.min(90, rawMinutes));

  return {
    complexityScore: score,
    complexityTier,
    estimatedReviewMinutes,
  };
}

export function resolveAutoRoutedExecution(params: {
  provider: AiProviderKind;
  aiConfig: AiConfig;
  modelOverride?: string;
  effortOverride?: ReasoningEffort;
  complexity?: PrComplexityScore | StackComplexityScore;
}): {
  model: string | undefined;
  effort: ReasoningEffort | undefined;
  usedTier: ModelRoutingTier;
  recommendedTier: ModelRoutingTier;
  optimizationHint: string | null;
} {
  const { provider, aiConfig, modelOverride, effortOverride, complexity } = params;
  const recommendedTier: ModelRoutingTier =
    complexity?.optimization.recommendedTier ?? 'balanced';

  if (provider === 'local-analyzer') {
    return {
      model: 'structural-v1',
      effort: undefined,
      usedTier: 'local',
      recommendedTier,
      optimizationHint:
        complexity && complexity.tier !== 'low'
          ? `Complexity is ${complexity.tier.toUpperCase()} (${complexity.score}/100) — switch to Copilot CLI or Claude CLI (${complexity.optimization.recommendedCopilotModel} / ${complexity.optimization.recommendedClaudeModel}) for deeper intent analysis.`
          : 'Used offline local analyzer (0 AI credits).',
    };
  }

  const autoRoute = aiConfig.autoRouteByComplexity && !modelOverride && !aiConfig.model;
  let chosenModel = modelOverride ?? aiConfig.model;
  let chosenEffort: ReasoningEffort | undefined = effortOverride;

  if (autoRoute && complexity) {
    if (provider === 'copilot-cli') {
      chosenModel = pickTierModel(
        recommendedTier,
        aiConfig.modelTiers?.copilot,
        {
          low: 'claude-haiku-5.5',
          medium: 'claude-sonnet-5.5',
          high: 'gpt-6.2-astra',
        },
      );
      chosenEffort = chosenEffort ?? complexity.optimization.recommendedEffort;
    } else if (provider === 'claude-cli') {
      chosenModel = pickTierModel(
        recommendedTier,
        aiConfig.modelTiers?.claude,
        {
          low: 'haiku',
          medium: 'sonnet',
          high: 'opus',
        },
      );
      chosenEffort = chosenEffort ?? complexity.optimization.recommendedEffort;
    }
  }

  const usedTier = classifyModelTier(provider, chosenModel ?? 'auto');
  const optimizationHint = computePostRunHint({
    provider,
    usedModel: chosenModel ?? 'auto',
    usedTier,
    recommendedTier,
    complexity,
  });

  return {
    model: chosenModel,
    effort: chosenEffort,
    usedTier,
    recommendedTier,
    optimizationHint,
  };
}

export function classifyModelTier(provider: string, model: string): ModelRoutingTier {
  if (provider === 'local-analyzer') return 'local';
  const lower = model.toLowerCase();
  if (
    lower.includes('haiku') ||
    lower.includes('luna') ||
    lower.includes('terra') ||
    lower.includes('mini') ||
    lower.includes('flash') ||
    lower.includes('nano') ||
    lower.includes('7b') ||
    lower.includes('8b') ||
    lower.includes('27b')
  ) {
    return 'fast';
  }
  if (
    lower.includes('opus') ||
    lower.includes('fable') ||
    lower.includes('astra') ||
    lower.includes('carbon') ||
    lower.includes('argon') ||
    lower.includes('gpt-5.6-sol') ||
    lower.includes('o1') ||
    lower.includes('o3') ||
    lower.includes('pro') ||
    lower.includes('max')
  ) {
    return 'reasoning';
  }
  return 'balanced';
}

function buildOptimizationSuggestion(params: {
  score: number;
  tier: ComplexityTier;
  prKind: PrKind;
  estimatedPromptTokens: number;
  aiConfig?: AiConfig;
  isStack: boolean;
}): ModelOptimizationSuggestion {
  const { score, tier, prKind, aiConfig, isStack } = params;
  const copilotTiers = aiConfig?.modelTiers?.copilot;
  const claudeTiers = aiConfig?.modelTiers?.claude;

  if (tier === 'low') {
    const recommendedTier: ModelRoutingTier = score <= 12 && !isStack ? 'local' : 'fast';
    return {
      recommendedTier,
      recommendedCopilotModel: copilotTiers?.low ?? 'claude-haiku-5.5',
      recommendedClaudeModel: claudeTiers?.low ?? 'haiku',
      recommendedEffort: 'low',
      rationale:
        recommendedTier === 'local'
          ? `Very low complexity (${score}/100, ${prKind}). Local analyzer or a fast model is sufficient without burning reasoning credits.`
          : `Low complexity (${score}/100, ${prKind}). A fast lightweight model with low effort gives fast review clarity while saving ~60–75% credits.`,
      potentialSavingsHint: 'Avoid Opus / high-reasoning tiers on Low-complexity PRs.',
    };
  }

  if (tier === 'medium') {
    return {
      recommendedTier: 'balanced',
      recommendedCopilotModel: copilotTiers?.medium ?? 'claude-sonnet-5.5',
      recommendedClaudeModel: claudeTiers?.medium ?? 'sonnet',
      recommendedEffort: 'medium',
      rationale: `Medium complexity (${score}/100, ${prKind}). A balanced mid-tier model handles multi-file intent & citations accurately at moderate credit cost.`,
      potentialSavingsHint: 'Balanced tier keeps credit spend ~3–5× lower than frontier reasoning models.',
    };
  }

  return {
    recommendedTier: 'reasoning',
    recommendedCopilotModel: copilotTiers?.high ?? 'gpt-6.2-astra',
    recommendedClaudeModel: claudeTiers?.high ?? 'opus',
    recommendedEffort: 'high',
    rationale: `${tier === 'critical' ? 'Critical' : 'High'} complexity (${score}/100${isStack ? ' stack' : `, ${prKind}`}). High blast radius or sensitive zones warrant a high-reasoning model once for Recap, then reuse the Context Pack for cheap follow-up Chat.`,
    potentialSavingsHint: 'Generate 1 thorough Recap and ask targeted questions in Chat instead of regenerating multiple times.',
  };
}

function computePostRunHint(params: {
  provider: AiProviderKind;
  usedModel: string;
  usedTier: ModelRoutingTier;
  recommendedTier: ModelRoutingTier;
  complexity?: PrComplexityScore | StackComplexityScore;
}): string | null {
  const { usedModel, usedTier, recommendedTier, complexity } = params;
  if (!complexity) return null;

  const rank: Record<ModelRoutingTier, number> = {
    local: 0,
    fast: 1,
    balanced: 2,
    reasoning: 3,
  };

  if (rank[usedTier] > rank[recommendedTier]) {
    const recLabel =
      params.provider === 'claude-cli'
        ? complexity.optimization.recommendedClaudeModel
        : complexity.optimization.recommendedCopilotModel;
    return `Over-provisioned for complexity ${complexity.score}/100 (${complexity.tier}): ran ${usedModel} (${usedTier}), whereas ${recLabel} (${recommendedTier}) is sufficient and saves credits.`;
  }
  if (rank[usedTier] < rank[recommendedTier] && complexity.tier !== 'low') {
    return `Under-provisioned for complexity ${complexity.score}/100 (${complexity.tier}): consider retrying with a ${recommendedTier} model if any edge cases look uncertain.`;
  }
  return `Model tier (${usedTier}) matches complexity ${complexity.score}/100 (${complexity.tier}) well.`;
}

function pickTierModel(
  tier: ModelRoutingTier,
  custom: { low?: string; medium?: string; high?: string } | undefined,
  defaults: { low: string; medium: string; high: string },
): string {
  if (tier === 'local' || tier === 'fast') return custom?.low ?? defaults.low;
  if (tier === 'balanced') return custom?.medium ?? defaults.medium;
  return custom?.high ?? defaults.high;
}

function scoreToTier(score: number): ComplexityTier {
  if (score <= 25) return 'low';
  if (score <= 55) return 'medium';
  if (score <= 80) return 'high';
  return 'critical';
}

function countLogicDensityHits(patch: string): number {
  let hits = 0;
  for (const line of patch.split('\n')) {
    if (!line.startsWith('+') || line.startsWith('+++')) continue;
    const text = line.slice(1);
    if (
      /\b(if|else if|switch|case|catch|throw|while|for|await|Promise\.|transaction|SELECT|INSERT|UPDATE|DELETE|ALTER|mutex|lock)\b/.test(
        text,
      )
    ) {
      hits += 1;
    }
  }
  return hits;
}
