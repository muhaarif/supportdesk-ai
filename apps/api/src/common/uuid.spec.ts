import { canTransition } from '@supportdesk/shared';
import { isUuid } from './uuid';

describe('isUuid', () => {
  it('accepts a valid UUID', () => {
    expect(isUuid('3f2a9c1e-5b7d-4e8a-9c21-7d4e5f6a8b90')).toBe(true);
  });

  it('rejects SQL-looking input and non-strings', () => {
    expect(isUuid("x'; DROP TABLE tickets; --")).toBe(false);
    expect(isUuid('')).toBe(false);
    expect(isUuid(undefined)).toBe(false);
  });
});

describe('ticket status transitions', () => {
  it('allows open -> in_progress and blocks closed -> resolved', () => {
    expect(canTransition('open', 'in_progress')).toBe(true);
    expect(canTransition('closed', 'resolved')).toBe(false);
  });
});
