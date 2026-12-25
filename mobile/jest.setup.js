// expo-secure-store is a native module with no JS implementation under Jest.
// Credentials are covered by their own unit tests against this fake.
jest.mock('expo-secure-store', () => {
  const store = new Map();
  return {
    getItemAsync: jest.fn(async (k) => (store.has(k) ? store.get(k) : null)),
    setItemAsync: jest.fn(async (k, v) => void store.set(k, v)),
    deleteItemAsync: jest.fn(async (k) => void store.delete(k)),
    __store: store,
  };
});

// expo-crypto is a native module too: under Jest its digest resolves to an
// empty string. The PKCE tests need the arithmetic to be real, so this fake
// runs on Node's crypto — same algorithm, same output encodings.
jest.mock('expo-crypto', () => {
  const node = require('node:crypto');
  return {
    CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
    CryptoEncoding: { BASE64: 'base64', HEX: 'hex' },
    getRandomBytes: (byteCount) => new Uint8Array(node.randomBytes(byteCount)),
    digestStringAsync: async (algorithm, data, options) => {
      if (algorithm !== 'SHA-256') throw new Error(`digest algorithm ${algorithm} is not faked`);
      const hash = node.createHash('sha256').update(data).digest();
      return (options ?? {}).encoding === 'base64' ? hash.toString('base64') : hash.toString('hex');
    },
  };
});

// React 18+ requires this for act-based rendering; jest-expo does not set it.
global.IS_REACT_ACT_ENVIRONMENT = true;

// Reanimated's own mock does not load in this version. This one ends every animation at once.
// Loaded here, it also wins over the one expo-router's testing library brings.
jest.mock('react-native-worklets', () => ({ scheduleOnRN: (fn, ...args) => fn(...args) }));
jest.mock('react-native-reanimated', () => {
  const { useRef } = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: { View },
    useSharedValue(initial) {
      const box = useRef(null);
      if (!box.current) {
        let value = initial;
        box.current = { get: () => value, set: (next) => { value = next; } };
      }
      return box.current;
    },
    useAnimatedStyle: (style) => style(),
    withTiming(to, _config, done) {
      if (done) done(true);
      return to;
    },
  };
});
require('react-native-worklets');
require('react-native-reanimated');
