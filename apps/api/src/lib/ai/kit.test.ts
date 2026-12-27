import { describe, expect, it } from 'vitest';
import { myr, pick, rm } from './kit';

const one = (list: string[], asked: string): string => { try { return pick(list, asked, (x) => [x], 'leg'); } catch (e) { return (e as Error).message; } };

describe('finding what a person means', () => {
  it('takes a whole name before a part of one, and never guesses between two', () => {
    expect(one(['Back cushion', 'Back cushion, large'], 'back cushion')).toBe('Back cushion');
    expect(one(['8212 MOSSA', '8210 TANNAH'], '8212')).toBe('8212 MOSSA');
    expect(one(['EM-01 Pearl', 'EM-02 Sand'], 'em-0')).toMatch(/^More than one leg matches/);
    expect(one(['A', 'B'], 'C')).toBe('No leg matches "C". There are: A, B.');
  });
  it('takes a name however its spaces and inches are written', () => {
    expect(one(['MONZA HALF LEATHER  113', 'MONZA HALF LEATHER  1130'], 'monza half leather 113')).toBe('MONZA HALF LEATHER  113');
    expect(one(['11“', "13''", '14"'], '13”')).toBe("13''");
    expect(one(['13"', "13''"], "13''")).toBe("13''");
  });
  it('takes a number for that number', () => {
    expect(one(['10"', '12"'], '2')).toMatch(/^No leg matches/);
    expect(one(['1"', '10"', '1.5"'], '1')).toBe('1"');
    expect(one(['6 months', '16 months'], '6')).toBe('6 months');
    expect(one(['BF-01', 'BF-101'], '01')).toBe('BF-01');
  });
});

it('writes an amount with its sen only when there are any', () => {
  expect([rm(159000), rm(16050), rm(null), myr(2990), myr(39.5)]).toEqual(['RM 1,590', 'RM 160.50', 'RM 0', 'RM 2,990', 'RM 39.50']);
});
