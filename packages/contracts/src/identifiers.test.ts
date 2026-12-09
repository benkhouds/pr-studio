import { describe, expect, it } from 'vitest';
import { parseGitHubPrUrl } from './identifiers.js';

describe('parseGitHubPrUrl', () => {
  it('parses full github.com pull request URLs', () => {
    expect(parseGitHubPrUrl('https://github.com/octocat/hello-world/pull/42/files')).toEqual({
      host: 'github.com',
      owner: 'octocat',
      repo: 'hello-world',
      number: 42,
    });
  });

  it('parses owner/repo#number shorthand', () => {
    expect(parseGitHubPrUrl('octocat/hello-world#105')).toEqual({
      host: 'github.com',
      owner: 'octocat',
      repo: 'hello-world',
      number: 105,
    });
  });

  it('rejects non-github.com hosts', () => {
    const result = parseGitHubPrUrl('https://gitlab.com/org/repo/pull/12');
    expect('error' in result).toBe(true);
    if ('error' in result) {
      expect(result.error).toContain('Unsupported host');
    }
  });

  it('rejects path traversal segments', () => {
    const result = parseGitHubPrUrl('https://github.com/../secret/pull/1');
    expect('error' in result).toBe(true);
  });
});
