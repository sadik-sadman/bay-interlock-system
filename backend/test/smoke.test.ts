import { describe, expect, it } from 'vitest';
import { DIRECTIONS } from '../src/domain/types.js';

describe('domain scaffold', () => {
  it('knows the four approach directions', () => {
    expect(DIRECTIONS).toEqual(['NORTH', 'SOUTH', 'EAST', 'WEST']);
  });
});
