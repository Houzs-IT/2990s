import { describe, expect, it } from 'vitest';
import { serverWords } from './server-words';

const refused = (status: string, body: unknown) => new Error(`${status}: ${JSON.stringify(body)}`);

describe('serverWords', () => {
  it("shows the server's own sentence, not the code around it", () => {
    expect(serverWords(refused('400 Bad Request', { error: 'combo_one_piece_set', message: 'Each module of a set needs its own slot.' })))
      .toBe('Each module of a set needs its own slot.');
    expect(serverWords(refused('500 Internal Server Error', { error: 'write_failed', reason: 'The database is busy.' }))).toBe('The database is busy.');
  });

  it('puts a bare code in words', () => {
    expect(serverWords(refused('404 Not Found', { error: 'not_found' }))).toBe('not found');
  });

  it('leaves anything else as it is', () => {
    expect(serverWords(new Error('Failed to fetch'))).toBe('Failed to fetch');
    expect(serverWords(new Error('502 Bad Gateway: {not json'))).toBe('502 Bad Gateway: {not json');
    expect(serverWords(refused('400 Bad Request', { issues: [] }))).toBe('400 Bad Request: {"issues":[]}');
    expect(serverWords('cancelled')).toBe('cancelled');
  });
});
