import { describe, expect, it } from 'vitest';
import { matchRoute } from '../src/index';
import { pairCode, safeEqual, sha256Hex } from '../src/crypto';
import { extensionFor } from '../src/uploads';
import { formatCode, normalizeCode } from '../src/family';

describe('router', () => {
  it('matches params', () => {
    const m = matchRoute('PUT', '/api/admin/uploads/abc/parts/3');
    expect(m?.params).toEqual({ id: 'abc', n: '3' });
  });
  it('respects method and length', () => {
    expect(matchRoute('POST', '/api/titles')).toBeNull();
    expect(matchRoute('GET', '/api/titles/x')).toBeNull();
  });
});

describe('crypto helpers', () => {
  it('makes readable pair codes', () => {
    for (let i = 0; i < 50; i++) expect(pairCode()).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  });
  it('compares tokens', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
  it('hashes', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
});

describe('upload types', () => {
  it('accepts video files', () => {
    expect(extensionFor('movie.mp4', 'video/mp4')).toBe('mp4');
    expect(extensionFor('movie.MKV', '')).toBe('mkv');
  });
  it('rejects others', () => {
    expect(() => extensionFor('notes.txt', 'text/plain')).toThrow();
  });
});

describe('family access', () => {
  it('normalizes typed codes', () => {
    expect(normalizeCode('k7qp-2mxa')).toBe('K7QP2MXA');
    expect(normalizeCode(' K7QP 2MXA ')).toBe('K7QP2MXA');
    expect(normalizeCode(undefined)).toBe('');
  });
  it('formats codes for reading out', () => {
    expect(formatCode('K7QP2MXA')).toBe('K7QP-2MXA');
  });
  it('routes the join and admin endpoints', () => {
    expect(matchRoute('POST', '/api/join')).not.toBeNull();
    expect(matchRoute('POST', '/api/admin/family/rotate')).not.toBeNull();
    expect(matchRoute('PUT', '/api/admin/android-app')).not.toBeNull();
  });
  it('makes 8-letter family codes', () => {
    expect(pairCode(8)).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
  });
});
