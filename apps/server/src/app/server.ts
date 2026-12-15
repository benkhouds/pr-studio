import fs from 'node:fs';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { ChatService } from '../features/chat/service.js';
import { registerChatRoutes } from '../features/chat/routes.js';
import { registerWorkspaceRoutes } from '../features/chat/workspace-routes.js';
import { ManagedClones } from '../features/chat/managed-clones.js';
import { PrCheckoutPool } from '../features/chat/pr-checkouts.js';
import {
  ReviewAgentService,
  ReviewAgentServiceError,
  type AgentCompletionFn,
} from '../features/agents/service.js';
import { registerAgentRoutes } from '../features/agents/routes.js';
import { CommentService, CommentServiceError } from '../features/comments/service.js';
import { registerCommentRoutes } from '../features/comments/routes.js';
import {
  GuidedReviewService,
  GuidedReviewServiceError,
  type GuidedReviewCompletionFn,
} from '../features/guided-review/service.js';
import { registerGuidedReviewRoutes } from '../features/guided-review/routes.js';
import { registerPreferencesRoutes } from '../features/preferences/routes.js';
import { PullRequestService } from '../features/pull-requests/service.js';
import { registerPullRequestRoutes } from '../features/pull-requests/routes.js';
import { RecapService, RecapServiceError } from '../features/recaps/service.js';
import { registerRecapRoutes } from '../features/recaps/routes.js';
import { StackService } from '../features/stacks/service.js';
import { registerStackRoutes } from '../features/stacks/routes.js';
import { registerUsageRoutes } from '../features/usage/routes.js';
import { cacheGitHubGateway } from '../integrations/github/cached-gateway.js';
import { detectLocalClis } from '../integrations/ai/cli-runner.js';
import { getAiModelsCatalog } from '../integrations/ai/model-catalog.js';
import { createRecapProvider } from '../integrations/ai/providers.js';
import type { RecapProviderFactory } from '../integrations/ai/types.js';
import type { ChatCompletionFn } from '../features/chat/service.js';
import { GitHubGatewayError, type GitHubGateway } from '../integrations/github/types.js';
import type { ReviewStore } from '../persistence/review-store.js';
import type { ServerConfig } from './config.js';
import { registerLoopbackSecurity } from './security.js';

export interface AppDependencies {
  config: ServerConfig;
  store: ReviewStore;
  github: GitHubGateway;
  recapProviderFactory?: RecapProviderFactory;
  chatCompletionFn?: ChatCompletionFn;
  agentCompletionFn?: AgentCompletionFn;
  prCheckoutPool?: PrCheckoutPool;
  guidedReviewCompletionFn?: GuidedReviewCompletionFn;
  logger?: boolean;
}

export function createApp(deps: AppDependencies): FastifyInstance {
  const app = Fastify({
    logger:
      deps.logger === false
        ? false
        : {
            level: process.env.PR_STUDIO_LOG_LEVEL ?? 'info',
            redact: {
              paths: [
                'req.headers.authorization',
                'req.headers["x-pr-studio-token"]',
                'req.body',
              ],
              censor: '[REDACTED]',
            },
          },
  });

  registerLoopbackSecurity(app, deps.config.sessionToken);

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(400).send({
        error: 'Validation error.',
        code: 'VALIDATION_ERROR',
        details: error.issues,
      });
    }
    if (error instanceof CommentServiceError) {
      return reply.code(error.statusCode).send({
        error: error.message,
        code: error.code,
        details: error.details,
      });
    }
    if (error instanceof RecapServiceError) {
      return reply.code(error.statusCode).send({
        error: error.message,
        code: error.code,
      });
    }
    if (error instanceof GuidedReviewServiceError) {
      return reply.code(error.statusCode).send({
        error: error.message,
        code: error.code,
      });
    }
    if (error instanceof ReviewAgentServiceError) {
      return reply.code(error.statusCode).send({
        error: error.message,
        code: error.code,
      });
    }
    if (error instanceof GitHubGatewayError) {
      const status =
        error.statusCode ??
        (error.code === 'NOT_INSTALLED' || error.code === 'NOT_AUTHENTICATED'
          ? 503
          : error.code === 'NOT_FOUND'
            ? 404
            : error.code === 'FORBIDDEN'
              ? 403
              : error.code === 'RATE_LIMITED'
                ? 429
                : error.code === 'VALIDATION'
                  ? 422
                  : 502);
      return reply.code(status).send({
        error: error.message,
        code: error.code,
      });
    }

    app.log.error({ err: error }, 'Unhandled server error');
    return reply.code(500).send({
      error: error instanceof Error ? error.message : 'Internal server error.',
      code: 'INTERNAL_ERROR',
    });
  });

  app.get('/api/health', async () => ({ status: 'ok' }));

  let cachedLocalClis: Awaited<ReturnType<typeof detectLocalClis>> | null = null;
  let cachedLocalClisAt = 0;

  app.get('/api/session', async () => {
    if (!cachedLocalClis || Date.now() - cachedLocalClisAt > 60_000) {
      cachedLocalClis = await detectLocalClis();
      cachedLocalClisAt = Date.now();
    }
    return {
      token: deps.config.sessionToken,
      dataDir: deps.config.dataDir,
      host: deps.config.host,
      port: deps.config.port,
      aiEnvConfigured: {
        openai: Boolean(process.env.OPENAI_API_KEY),
        anthropic: Boolean(process.env.ANTHROPIC_API_KEY),
        customKey: Boolean(process.env.PR_STUDIO_AI_API_KEY),
      },
      localClis: cachedLocalClis,
      adoPatConfigured: Boolean(process.env.AZURE_DEVOPS_EXT_PAT),
    };
  });

  app.get('/api/diagnostics/gh', async () => {
    return deps.github.getDiagnostics();
  });

  app.get('/api/ai/models', async (request) => {
    const query = request.query as { refresh?: string } | undefined;
    return getAiModelsCatalog(query?.refresh === 'true');
  });

  const github = cacheGitHubGateway(deps.github, deps.store);
  const managedClones = new ManagedClones(path.join(deps.config.dataDir, 'repos'));
  const checkoutPool =
    deps.prCheckoutPool ?? new PrCheckoutPool(path.join(deps.config.dataDir, 'pr-checkouts'));
  const prService = new PullRequestService(github, deps.store, managedClones);
  const commentService = new CommentService(github, deps.store);
  const stackService = new StackService(github, deps.store, prService);
  const recapService = new RecapService(
    deps.store,
    prService,
    stackService,
    deps.recapProviderFactory ?? createRecapProvider,
    github,
  );
  const chatService = new ChatService(
    deps.store,
    recapService,
    deps.chatCompletionFn,
    github,
    { checkouts: checkoutPool, managedClones },
  );
  const reviewAgentService = new ReviewAgentService(
    deps.store,
    recapService,
    commentService,
    deps.agentCompletionFn,
    { checkouts: checkoutPool, managedClones },
  );
  const guidedReviewService = new GuidedReviewService(
    deps.store,
    prService,
    deps.guidedReviewCompletionFn,
  );

  registerPreferencesRoutes(app, deps.store);
  registerPullRequestRoutes(app, prService);
  registerCommentRoutes(app, commentService);
  registerStackRoutes(app, stackService);
  registerRecapRoutes(app, recapService);
  registerChatRoutes(app, chatService);
  registerAgentRoutes(app, reviewAgentService);
  registerWorkspaceRoutes(app, deps.store, managedClones);
  registerGuidedReviewRoutes(app, guidedReviewService);
  registerUsageRoutes(app, deps.store);

  // Serve built frontend locally when available
  if (fs.existsSync(deps.config.webDistDir)) {
    app.register(fastifyStatic, {
      root: deps.config.webDistDir,
      prefix: '/',
      // Resolve files per request so assets produced by a rebuild are served without a
      // restart; misses fall through to the SPA fallback below.
      wildcard: true,
    });

    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api/')) {
        return reply.code(404).send({ error: 'API route not found.', code: 'NOT_FOUND' });
      }
      if (/\.[a-z0-9]+$/i.test(request.url.split('?')[0] ?? '')) {
        return reply.code(404).send({ error: 'Not found.' });
      }
      const indexHtml = path.join(deps.config.webDistDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        return reply.type('text/html').send(fs.readFileSync(indexHtml, 'utf8'));
      }
      return reply.code(404).send({ error: 'Not found.' });
    });
  }

  return app;
}
