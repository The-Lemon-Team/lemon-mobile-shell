import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStandardLemonPresets,
  createNetworkEnvManager,
  dispatchBackButton,
  extractSharedUrl,
  normalizeApiUrl,
  normalizeIncomingShare,
  registerBackHandler,
  resetBackHandlersForTests,
} from '../dist/index.js';

test('normalizeApiUrl trims whitespace and trailing slashes', () => {
  assert.equal(normalizeApiUrl('  http://192.168.1.100:3070/// '), 'http://192.168.1.100:3070');
});

test('buildStandardLemonPresets generates LAN and Tailscale defaults', () => {
  const presets = buildStandardLemonPresets({ port: 3070, serviceLabel: 'lemon-watchers' });
  assert.equal(presets.lan.defaultUrl, 'http://192.168.1.100:3070');
  assert.equal(presets.tailscale.defaultUrl, 'http://100.72.50.18:3070');
});

test('createNetworkEnvManager resolves custom URL overrides', () => {
  const presets = buildStandardLemonPresets({ port: 3001, serviceLabel: 'lemon-seasons' });
  const env = createNetworkEnvManager({
    storagePrefix: 'test_feed',
    presets,
    healthPath: '/health',
  });
  assert.equal(env.resolveBaseUrl('lan', {}), 'http://192.168.1.100:3001');
  assert.equal(env.resolveBaseUrl('tailscale', { tailscale: 'http://100.1.2.3:3001/' }), 'http://100.1.2.3:3001');
});

test('registerBackHandler respects priority and LIFO order', () => {
  resetBackHandlersForTests();
  const calls = [];
  const offLow = registerBackHandler(() => {
    calls.push('low');
    return true;
  }, 10);
  const offHigh = registerBackHandler(() => {
    calls.push('high');
    return false;
  }, 100);
  const offMid = registerBackHandler(() => {
    calls.push('mid');
    return true;
  }, 50);

  assert.equal(dispatchBackButton(false), true);
  assert.deepEqual(calls, ['high', 'mid']);

  offMid();
  offHigh();
  calls.length = 0;
  assert.equal(dispatchBackButton(false), true);
  assert.deepEqual(calls, ['low']);
  offLow();
  resetBackHandlersForTests();
});

test('extractSharedUrl handles trailing punctuation and balanced parens', () => {
  assert.equal(
    extractSharedUrl('Check this out: https://en.wikipedia.org/wiki/Capacitor_(software).'),
    'https://en.wikipedia.org/wiki/Capacitor_(software)',
  );
  const normalized = normalizeIncomingShare(
    { text: 'Great article https://example.com/news/123!', subject: 'News' },
    'android',
  );
  assert.equal(normalized?.url, 'https://example.com/news/123');
  assert.equal(normalized?.subject, 'News');
});
