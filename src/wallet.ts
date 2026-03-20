import { BrowserProvider, Contract, ethers } from 'ethers';

export type UniversalProfile = {
  username: string;
  avatar: string;
};

export type UniversalProfileConnection = {
  provider: Eip1193Provider;
  account: string | null;
  profile: UniversalProfile | null;
};

type Eip1193Provider = {
  request(args: { method: string; params?: unknown[] | object }): Promise<unknown>;
  isUniversalProfile?: boolean;
  isLukso?: boolean;
  isUPProvider?: boolean;
  isMetaMask?: boolean;
};

const LSP3_PROFILE_KEY =
  '0x5ef83ad9559033e6e941db7d7c495acdce616347d28e90c7ce47cbfcfcad3bc5';
const IPFS_GATEWAY = 'https://api.universalprofile.cloud/ipfs/';
const CONNECT_TIMEOUT_MS = 45000;
const PROFILE_TIMEOUT_MS = 5000;

declare global {
  interface Window {
    ethereum?: Eip1193Provider & { providers?: Eip1193Provider[] };
    lukso?: Eip1193Provider;
    universalProfileProvider?: Eip1193Provider;
    upProvider?: Eip1193Provider;
  }
}

function toGatewayUrl(value: string): string {
  if (!value) {
    return '';
  }
  if (value.startsWith('ipfs://')) {
    return `${IPFS_GATEWAY}${value.slice('ipfs://'.length)}`;
  }
  return value;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: number | undefined;
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      timer = window.setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    }),
  ]).finally(() => {
    if (timer) {
      window.clearTimeout(timer);
    }
  });
}

function getFallbackProfile(account: string): UniversalProfile {
  return {
    username: `UP-${account.slice(2, 6)}`,
    avatar: `https://api.dicebear.com/9.x/shapes/svg?seed=${account}`,
  };
}

async function loadUpProviderPolyfill() {
  try {
    const packageName = '@lukso/up-provider';
    await import(/* @vite-ignore */ packageName);
  } catch {
    return;
  }
}

function collectProviderCandidates(): Eip1193Provider[] {
  const providers: Eip1193Provider[] = [];

  const push = (provider?: Eip1193Provider | null) => {
    if (!provider || typeof provider.request !== 'function' || providers.includes(provider)) {
      return;
    }
    providers.push(provider);
  };

  if (typeof window === 'undefined') {
    return providers;
  }

  push(window.lukso);
  push(window.universalProfileProvider);
  push(window.upProvider);
  push(window.ethereum);

  if (Array.isArray(window.ethereum?.providers)) {
    window.ethereum.providers.forEach(push);
  }

  return providers;
}

function scoreProvider(provider: Eip1193Provider): number {
  let score = 0;
  if (typeof window !== 'undefined' && provider === window.lukso) {
    score += 100;
  }
  if (provider.isUniversalProfile || provider.isLukso || provider.isUPProvider) {
    score += 50;
  }
  if (provider.isMetaMask) {
    score -= 10;
  }
  return score;
}

function selectBestProvider(): Eip1193Provider | null {
  const candidates = collectProviderCandidates();
  if (!candidates.length) {
    return null;
  }
  return candidates.sort((left, right) => scoreProvider(right) - scoreProvider(left))[0] ?? null;
}

function isNoMethodError(error: unknown): boolean {
  const message = String((error as { message?: string })?.message ?? '');
  return /method not found|unsupported|does not exist|not available/i.test(message);
}

async function requestAccounts(provider: Eip1193Provider): Promise<string[]> {
  const methods = ['eth_requestAccounts', 'up_requestAccounts'];

  for (const method of methods) {
    try {
      const result = await withTimeout(
        provider.request({ method, params: [] }) as Promise<string[]>,
        CONNECT_TIMEOUT_MS,
        'Wallet connection',
      );
      if (Array.isArray(result) && result.length) {
        return result;
      }
    } catch (error) {
      if (!isNoMethodError(error)) {
        throw error;
      }
    }
  }

  const result = (await provider.request({ method: 'eth_accounts' })) as string[];
  return Array.isArray(result) ? result : [];
}

function extractFirstUrlFromVerifiableUri(encodedValue: string): string {
  if (!encodedValue || encodedValue === '0x') {
    return '';
  }

  const bytes = ethers.getBytes(encodedValue);
  let plain = '';
  for (const byte of bytes) {
    plain += byte >= 32 && byte <= 126 ? String.fromCharCode(byte) : ' ';
  }

  const match = plain.match(/(ipfs:\/\/[^\s]+|https?:\/\/[^\s]+)/i);
  return match?.[1] ?? '';
}

async function fetchUniversalProfile(
  account: string,
  provider: Eip1193Provider,
): Promise<UniversalProfile> {
  try {
    const ethersProvider = new BrowserProvider(provider);
    const up = new Contract(account, ['function getData(bytes32) view returns (bytes)'], ethersProvider);
    const encoded = (await up.getData(LSP3_PROFILE_KEY)) as string;
    const metadataUrl = extractFirstUrlFromVerifiableUri(encoded);
    if (!metadataUrl) {
      return getFallbackProfile(account);
    }

    const response = await fetch(toGatewayUrl(metadataUrl));
    if (!response.ok) {
      return getFallbackProfile(account);
    }

    const payload = (await response.json()) as {
      LSP3Profile?: { name?: string; profileImage?: Array<{ url?: string }> };
      name?: string;
      profileImage?: Array<{ url?: string }>;
    };

    const profile = payload.LSP3Profile ?? payload;
    const username = String(profile?.name ?? '').trim() || getFallbackProfile(account).username;
    const image = Array.isArray(profile?.profileImage) ? profile.profileImage[0] : null;
    const avatar = toGatewayUrl(image?.url ?? '') || getFallbackProfile(account).avatar;
    return { username, avatar };
  } catch {
    return getFallbackProfile(account);
  }
}

export async function connectUniversalProfile(): Promise<UniversalProfileConnection> {
  await loadUpProviderPolyfill();
  const provider = selectBestProvider();

  if (!provider) {
    throw new Error('No compatible Universal Profile wallet found.');
  }

  const accounts = await requestAccounts(provider);
  const account = accounts[0] ?? null;
  if (!account) {
    return { provider, account: null, profile: null };
  }

  const profile = await withTimeout(
    fetchUniversalProfile(account, provider),
    PROFILE_TIMEOUT_MS,
    'Profile fetch',
  ).catch(() => getFallbackProfile(account));

  return { provider, account, profile };
}
