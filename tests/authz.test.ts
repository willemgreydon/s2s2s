import { test } from 'node:test';
import assert from 'node:assert/strict';
import { roleHas, permissionsFor, isRole, ROLES, type Role, type Permission } from '../lib/shared/permissions';
import { isAllowedOrigin } from '../lib/server/authz';

test('same-origin CSRF check: only the exact app origin passes; missing/foreign rejected', () => {
  const app = 'https://app.s2s2s.example';
  assert.equal(isAllowedOrigin('https://app.s2s2s.example', app), true);
  assert.equal(isAllowedOrigin(null, app), false, 'missing Origin must be rejected');
  assert.equal(isAllowedOrigin('https://evil.example', app), false);
  assert.equal(isAllowedOrigin('http://app.s2s2s.example', app), false, 'scheme mismatch must fail');
  assert.equal(isAllowedOrigin('https://app.s2s2s.example.evil.com', app), false, 'suffix trick must fail');
});

// Negative-and-positive matrix: assert the EXACT role/permission boundary, not
// just that something is allowed/denied, so a widened role is caught.
const EXPECT: Record<Role, { allow: Permission[]; deny: Permission[] }> = {
  OWNER:     { allow: ['settings.manage','members.manage','content.create','review.decide','publications.schedule','channels.manage'], deny: [] },
  ADMIN:     { allow: ['members.manage','content.create','review.decide','publications.schedule','channels.manage'], deny: ['settings.manage'] },
  EDITOR:    { allow: ['content.create','content.update','content.read'], deny: ['review.decide','publications.schedule','members.manage','channels.manage','settings.manage'] },
  REVIEWER:  { allow: ['review.decide','content.read'], deny: ['content.create','publications.schedule','members.manage','channels.manage'] },
  PUBLISHER: { allow: ['publications.schedule','publications.cancel','content.read'], deny: ['content.create','review.decide','members.manage','channels.manage'] },
  VIEWER:    { allow: ['workspace.read','content.read','publications.read'], deny: ['content.create','content.update','review.decide','publications.schedule','channels.manage','members.manage','settings.manage'] },
};

test('every role grants exactly its intended permissions', () => {
  for (const role of ROLES) {
    for (const p of EXPECT[role].allow) assert.equal(roleHas(role, p), true, `${role} should allow ${p}`);
    for (const p of EXPECT[role].deny)  assert.equal(roleHas(role, p), false, `${role} should DENY ${p}`);
  }
});

test('only OWNER may manage workspace settings', () => {
  assert.equal(roleHas('OWNER','settings.manage'), true);
  for (const role of ROLES.filter(r => r !== 'OWNER'))
    assert.equal(roleHas(role,'settings.manage'), false, `${role} must not manage settings`);
});

test('only OWNER/ADMIN may manage members', () => {
  for (const role of ROLES)
    assert.equal(roleHas(role,'members.manage'), role === 'OWNER' || role === 'ADMIN');
});

test('every role can read its workspace; no role below EDITOR can create content', () => {
  for (const role of ROLES) assert.equal(roleHas(role,'workspace.read'), true, `${role} reads workspace`);
  for (const role of ['REVIEWER','PUBLISHER','VIEWER'] as Role[])
    assert.equal(roleHas(role,'content.create'), false, `${role} must not create content`);
});

test('isRole rejects unknown roles (defense against stringly-typed drift)', () => {
  assert.equal(isRole('OWNER'), true);
  for (const v of ['owner','SUPERADMIN','', 'admin']) assert.equal(isRole(v), false, `${v} is not a role`);
});

test('permissionsFor returns a copy, never the internal array', () => {
  const a = permissionsFor('VIEWER'); a.push('settings.manage');
  assert.equal(roleHas('VIEWER','settings.manage'), false, 'mutating the returned list must not leak into the model');
});
