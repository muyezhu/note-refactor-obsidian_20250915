import { describe, expect, it } from '@jest/globals';
import NRDoc from '../src/doc';
import { NoteRefactorSettings } from '../src/settings';

describe('List splitting', () => {
  const doc = new NRDoc(new NoteRefactorSettings(), undefined, undefined);

  it('splits unordered lists with nested content', () => {
    const lines = [
      '- First item',
      '  Continuation line',
      '  - Nested bullet',
      '',
      '- Second item'
    ];

    const items = doc.splitListLines(lines);
    expect(items).toHaveLength(2);
    expect(items[0].sanitizedLines).toEqual([
      'First item',
      'Continuation line',
      '  - Nested bullet',
      ''
    ]);
    expect(items[0].prefix).toBe('- ');
    expect(items[1].sanitizedLines).toEqual(['Second item']);
  });

  it('splits ordered lists', () => {
    const lines = [
      '1. First',
      '2. Second',
      '3. Third'
    ];

    const items = doc.splitListLines(lines);
    expect(items).toHaveLength(3);
    expect(items.map(item => item.prefix)).toEqual(['1. ', '2. ', '3. ']);
    expect(items.map(item => item.sanitizedLines[0])).toEqual(['First', 'Second', 'Third']);
  });

  it('preserves task markers and promotes non-empty lines', () => {
    const lines = [
      '- [ ] Task 1',
      '- ',
      '  Task details'
    ];

    const items = doc.splitListLines(lines);
    expect(items).toHaveLength(2);
    expect(items[0].sanitizedLines[0]).toBe('[ ] Task 1');
    expect(items[1].sanitizedLines).toEqual(['Task details']);
    expect(items[1].prefix).toBe('- ');
  });
});
