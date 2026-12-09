import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function registerLoopbackSecurity(app: FastifyInstance, sessionToken: string): void {
  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    const rawHost = request.headers.host;
    if (rawHost) {
      const hostName = extractHostName(rawHost);
      if (!LOOPBACK_HOSTS.has(hostName)) {
        return reply.code(403).send({
          error: 'Forbidden: PR Studio only accepts loopback Host headers.',
          code: 'INVALID_HOST',
        });
      }
    }

    const origin = request.headers.origin;
    if (origin) {
      if (!isAllowedLoopbackOrigin(origin)) {
        return reply.code(403).send({
          error: 'Forbidden: cross-origin requests are not allowed.',
          code: 'INVALID_ORIGIN',
        });
      }
    }

    if (request.url.startsWith('/api/') && MUTATING_METHODS.has(request.method)) {
      const provided = request.headers['x-pr-studio-token'];
      if (provided !== sessionToken) {
        return reply.code(403).send({
          error: 'Forbidden: missing or invalid session token.',
          code: 'INVALID_SESSION_TOKEN',
        });
      }
    }
  });
}

function extractHostName(hostHeader: string): string {
  const trimmed = hostHeader.trim().toLowerCase();
  if (trimmed.startsWith('[')) {
    const endIdx = trimmed.indexOf(']');
    return endIdx !== -1 ? trimmed.slice(0, endIdx + 1) : trimmed;
  }
  const colonIdx = trimmed.indexOf(':');
  return colonIdx !== -1 ? trimmed.slice(0, colonIdx) : trimmed;
}

function isAllowedLoopbackOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const hostname = parsed.hostname.toLowerCase();
    return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1' || hostname === '[::1]';
  } catch {
    return false;
  }
}
