import { test } from 'node:test';
import assert from 'node:assert/strict';
import { composeCaption, PUBLISHABLE } from '../lib/shared/providers';
import { validatePublishTarget } from '../lib/shared/capabilities';
import { normalizedHashtags, isSafePostFolder } from '../lib/server/importer';
import { encrypt, decrypt, hashPassword, checkPassword, signPublicAsset } from '../lib/server/security';

test('caption composition removes duplicate hashtags',()=>{
  assert.equal(composeCaption('Hello',['#Signal','Signal','automation']),'Hello\n\n#Signal #automation');
});
test('hashtags parse as safe, unique tokens',()=>{
  assert.deepEqual(normalizedHashtags('#one, #two two #three!'),['one','two']);
});
test('folder traversal and hidden names refused',()=>{
  assert.equal(isSafePostFolder('product-launch'),true);
  for(const v of ['../x','.hidden','../','a/b','a b'])assert.equal(isSafePostFolder(v),false);
});
test('capability matrix refuses unimplemented APIs',()=>{
  assert.equal(PUBLISHABLE.has('facebook'),true);
  assert.equal(PUBLISHABLE.has('snapchat'),false);
  assert.equal(PUBLISHABLE.has('tiktok'),false);
});
test('tokens encrypt, decrypt, tamper fails',()=>{
  process.env.ENCRYPTION_KEY='b'.repeat(64);
  const value=encrypt('test-token');assert.notEqual(value,'test-token');
  assert.equal(decrypt(value),'test-token');
  // Flip the last ciphertext nibble to a guaranteed-different hex digit so the
  // tamper is never a no-op (the random IV means any fixed char can collide).
  const tampered=value.slice(0,-1)+(value.endsWith('0')?'1':'0');
  assert.throws(()=>decrypt(tampered));
  assert.equal(signPublicAsset('123',456).length,64);
});
test('admin password hash and verify',()=>{
  const hashed=hashPassword('VeryLongUniquePass#123');
  assert.equal(checkPassword('VeryLongUniquePass#123',hashed),true);
  assert.equal(checkPassword('wrong',hashed),false);
});

test('provider preflight blocks unsupported media and missing public storage',()=>{
  assert.match(validatePublishTarget('linkedin','Hello',[],['image/jpeg'],false)!,/text-only/);
  assert.match(validatePublishTarget('instagram','Hello',[],['image/jpeg'],false)!,/PUBLIC_MEDIA_BASE_URL/);
  assert.equal(validatePublishTarget('facebook','Hello',[],[],false),null);
  assert.match(validatePublishTarget('snapchat','Hello',[],[],false)!,/not implemented/);
});
