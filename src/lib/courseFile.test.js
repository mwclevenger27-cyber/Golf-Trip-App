import { describe, it, expect } from 'vitest';
import { courseFileNo } from '../useGreens.js';

describe('courseFileNo', () => {
  it('follows the course name, not the round number', () => {
    expect(courseFileNo({ name: "Myrtle Beach National King's North", round_no: 2 })).toBe(3);
    expect(courseFileNo({ name: 'Myrtle Beach National South Creek', round_no: 3 })).toBe(2);
    expect(courseFileNo({ name: 'World Tour Golf Links', round_no: 1 })).toBe(1);
    expect(courseFileNo({ name: 'Arrowhead Country Club', round_no: 4 })).toBe(4);
    expect(courseFileNo({ name: 'Prestwick Country Club', round_no: 5 })).toBe('none');
  });
});
