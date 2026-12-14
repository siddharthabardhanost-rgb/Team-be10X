import type { IncomingMessage, ServerResponse } from 'http';
import crypto from 'crypto';

interface CachedLibraryData {
  libraryId: string;
  videos: any[];
  collections: Record<string, string>;
  fetchedAt: number;
}

const libraryCache = new Map<string, CachedLibraryData>();
const CACHE_TTL_MS = 60 * 1000;

const STOP_WORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'from', 'as', 'into',
  'about', 'and', 'or', 'but', 'if', 'then', 'so', 'than', 'that', 'this',
  'these', 'those', 'it', 'its', 'how', 'what', 'why', 'when', 'where',
  'which', 'who', 'whom', 'do', 'does', 'did', 'can', 'could', 'should',
  'would', 'will', 'just', 'my', 'your', 'our', 'their', 'me', 'you',
  'video', 'videos'
]);

const TOPIC_EXPANSIONS: Record<string, string[]> = {
  ai: ['artificial intelligence', 'llm', 'gpt', 'chatgpt', 'openai', 'claude', 'gemini', 'agent', 'agents', 'prompt', 'rag', 'ml', 'machine learning', 'deep learning', 'neural', 'langchain', 'automation', 'generative', 'copilot'],
  frontend: ['react', 'reactjs', 'next', 'nextjs', 'vue', 'angular', 'svelte', 'html', 'css', 'tailwind', 'javascript', 'typescript', 'ui', 'ux', 'dom', 'browser'],
  backend: ['node', 'nodejs', 'express', 'api', 'server', 'database', 'sql', 'postgres', 'postgresql', 'mongodb', 'python', 'django', 'fastapi', 'rest', 'graphql'],
  fullstack: ['react', 'next', 'nextjs', 'node', 'nodejs', 'database', 'api', 'frontend', 'backend'],
  database: ['db', 'sql', 'mysql', 'postgres', 'postgresql', 'mongodb', 'firebase', 'firestore', 'supabase', 'redis', 'prisma', 'drizzle', 'schema', 'query'],
  web: ['html', 'css', 'javascript', 'react', 'nextjs', 'node', 'frontend', 'backend', 'website', 'webapp'],
  webdev: ['html', 'css', 'javascript', 'react', 'nextjs', 'node', 'frontend', 'backend', 'website'],
  devops: ['deploy', 'deployment', 'vercel', 'docker', 'kubernetes', 'aws', 'cloud', 'cicd', 'github', 'hosting', 'server'],
  deployment: ['deploy', 'vercel', 'docker', 'aws', 'cloud', 'hosting', 'publish', 'production'],
  hosting: ['deploy', 'vercel', 'aws', 'cloud', 'server', 'domain'],
  edtech: ['course', 'lesson', 'module', 'student', 'learning', 'teacher', 'classroom', 'quiz', 'curriculum', 'training', 'education'],
  education: ['course', 'lesson', 'module', 'student', 'learning', 'teacher', 'classroom', 'training', 'tutorial'],
  marketing: ['seo', 'ads', 'growth', 'funnel', 'conversion', 'analytics', 'social', 'content', 'campaign', 'lead', 'leads'],
  automation: ['workflow', 'workflows', 'n8n', 'zapier', 'make', 'agent', 'agents', 'bot', 'script', 'automate', 'automated'],
  coding: ['code', 'programming', 'developer', 'software', 'javascript', 'python', 'typescript', 'react', 'cpp', 'java'],
  programming: ['code', 'coding', 'developer', 'software', 'javascript', 'python', 'typescript', 'algorithm', 'algorithms'],
  design: ['ui', 'ux', 'figma', 'css', 'tailwind', 'layout', 'styling', 'prototype'],
  cloud: ['aws', 'gcp', 'azure', 'vercel', 'firebase', 'serverless', 'docker'],
  security: ['auth', 'authentication', 'oauth', 'jwt', 'login', 'password', 'encryption', 'token', 'cors'],
  mobile: ['ios', 'android', 'react native', 'flutter', 'app', 'responsive'],
  data: ['analytics', 'database', 'sql', 'python', 'pandas', 'visualization', 'chart', 'charts'],
  rag: ['retrieval', 'embeddings', 'vector', 'pinecone', 'pgvector', 'llm', 'knowledge'],
  media: ['video', 'audio', 'stream', 'streaming', 'bunny', 'hls', 'player', 'encoding']
};

const SYNONYM_GROUPS: string[][] = [
  ['js', 'javascript'],
  ['ts', 'typescript'],
  ['py', 'python'],
  ['ai', 'artificial intelligence'],
  ['ml', 'machine learning'],
  ['dl', 'deep learning'],
  ['llm', 'large language model', 'gpt', 'chatgpt'],
  ['auth', 'authentication', 'login', 'signin', 'oauth', 'jwt'],
  ['ui', 'user interface', 'ux', 'interface'],
  ['api', 'endpoint', 'endpoints', 'rest', 'graphql', 'webhook'],
  ['db', 'database', 'databases'],
  ['app', 'apps', 'application', 'applications'],
  ['dev', 'developer', 'developers', 'development'],
  ['intro', 'introduction', 'beginner', 'beginners', 'basics', 'getting started', '101'],
  ['tut', 'tutorial', 'tutorials', 'guide', 'guides', 'walkthrough', 'howto'],
  ['course', 'lesson', 'lessons', 'module', 'modules', 'workshop', 'bootcamp', 'lecture', 'class'],
  ['ecom', 'ecommerce', 'store', 'shop'],
  ['seo', 'search engine optimization'],
  ['vid', 'video', 'videos'],
  ['cfg', 'config', 'configuration', 'settings', 'setup'],
  ['err', 'error', 'errors', 'bug', 'debug', 'fix', 'troubleshoot', 'troubleshooting'],
  ['yt', 'youtube'],
  ['next', 'nextjs'],
  ['node', 'nodejs'],
  ['react', 'reactjs'],
  ['vue', 'vuejs'],
  ['postgres', 'postgresql'],
  ['mongo', 'mongodb'],
  ['k8s', 'kubernetes'],
  ['prompt', 'prompts', 'prompting'],
  ['agent', 'agents', 'agentic'],
  ['workflow', 'workflows'],
  ['build', 'building', 'create', 'creating', 'make', 'making'],
  ['deploy', 'deploying', 'deployment', 'publish', 'publishing'],
  ['optimize', 'optimization', 'performance', 'speed']
];

const BIDIRECTIONAL_MAP = new Map<string, Set<string>>();
for (const group of SYNONYM_GROUPS) {
  for (const term of group) {
    if (!BIDIRECTIONAL_MAP.has(term)) {
      BIDIRECTIONAL_MAP.set(term, new Set());
    }
    const set = BIDIRECTIONAL_MAP.get(term)!;
    for (const other of group) {
      if (other !== term) set.add(other);
    }
  }
}

function preprocessSpecialTokens(input: string): string {
  return (input || '')
    .replace(/c\+\+/gi, ' cpp ')
    .replace(/c#/gi, ' csharp ')
    .replace(/f#/gi, ' fsharp ')
    .replace(/['’`]/g, '');
}

function normalizeText(input: string): string {
  return preprocessSpecialTokens(input)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function splitCamelAndNumbers(input: string): string {
  return preprocessSpecialTokens(input)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-zA-Z])(\d)/g, '$1 $2')
    .replace(/(\d)([a-zA-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function stemToken(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith('ies') && word.length > 4) return word.slice(0, -3) + 'y';
  if (word.endsWith('ied') && word.length > 4) return word.slice(0, -3) + 'y';
  if (word.endsWith('ing') && word.length > 5) return word.slice(0, -3);
  if (word.endsWith('ation') && word.length > 7) return word.slice(0, -5);
  if (word.endsWith('es') && word.length > 4 && !word.endsWith('ses') && !word.endsWith('ss')) {
    return word.slice(0, -2);
  }
  if (word.endsWith('ed') && word.length > 4) return word.slice(0, -2);
  if (word.endsWith('s') && !word.endsWith('ss') && !word.endsWith('us') && !word.endsWith('is')) {
    return word.slice(0, -1);
  }
  return word;
}

function editDistance(a: string, b: string, maxDist: number): number {
  const lenA = a.length;
  const lenB = b.length;
  if (Math.abs(lenA - lenB) > maxDist) return maxDist + 1;
  if (a === b) return 0;

  const dp: number[][] = Array.from({ length: lenA + 1 }, () => new Array(lenB + 1).fill(0));
  for (let i = 0; i <= lenA; i++) dp[i][0] = i;
  for (let j = 0; j <= lenB; j++) dp[0][j] = j;

  for (let i = 1; i <= lenA; i++) {
    let rowMin = maxDist + 1;
    for (let j = 1; j <= lenB; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + cost);
      }
      dp[i][j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
  }
  return dp[lenA][lenB];
}

function getRelatedTerms(token: string, stemmed: string): string[] {
  const related = new Set<string>();
  const addFrom = (key: string) => {
    const topicList = TOPIC_EXPANSIONS[key];
    if (topicList) topicList.forEach(t => related.add(t));
    const biSet = BIDIRECTIONAL_MAP.get(key);
    if (biSet) biSet.forEach(t => related.add(t));
  };
  addFrom(token);
  if (stemmed !== token) addFrom(stemmed);
  return Array.from(related);
}

function buildIndex(video: any) {
  const rawTitle = video.title || '';
  const normTitle = normalizeText(rawTitle);
  const splitTitle = splitCamelAndNumbers(rawTitle);
  const compactTitle = normTitle.replace(/\s+/g, '');

  const titleTokens = Array.from(new Set([
    ...normTitle.split(' ').filter(Boolean),
    ...splitTitle.split(' ').filter(Boolean)
  ]));
  const titleStems = Array.from(new Set(titleTokens.map(stemToken)));

  const metaParts: string[] = [];
  if (video.collectionName) metaParts.push(video.collectionName);
  if (video.category && video.category.toLowerCase() !== 'unknown') metaParts.push(video.category);
  if (Array.isArray(video.metaTags)) {
    for (const tag of video.metaTags) {
      if (tag?.value) metaParts.push(tag.value);
      if (tag?.property) metaParts.push(tag.property);
    }
  }
  if (video.guid) metaParts.push(video.guid);

  const rawMeta = metaParts.join(' ');
  const normMeta = normalizeText(rawMeta);
  const splitMeta = splitCamelAndNumbers(rawMeta);
  const compactMeta = normMeta.replace(/\s+/g, '');
  const metaTokens = Array.from(new Set([
    ...normMeta.split(' ').filter(Boolean),
    ...splitMeta.split(' ').filter(Boolean)
  ]));
  const metaStems = Array.from(new Set(metaTokens.map(stemToken)));

  return {
    video,
    normTitle,
    splitTitle,
    compactTitle,
    titleTokens,
    titleStems,
    normMeta,
    compactMeta,
    metaTokens,
    metaStems
  };
}

function scoreTokenAgainstTarget(
  qToken: string,
  qStem: string,
  targetTokens: string[],
  targetStems: string[],
  normTarget: string,
  compactTarget: string
): { score: number; kind: 'exact' | 'prefix' | 'fuzzy' | 'none' } {
  if (!qToken) return { score: 0, kind: 'none' };
  if (targetTokens.includes(qToken)) return { score: 120, kind: 'exact' };
  if (qStem.length >= 3 && targetStems.includes(qStem)) return { score: 105, kind: 'exact' };

  if (qToken.length >= 2) {
    for (const t of targetTokens) {
      if (t.startsWith(qToken) || (qToken.length >= 3 && t.includes(qToken))) {
        return { score: 90, kind: 'prefix' };
      }
      if (t.length >= 3 && qToken.startsWith(t)) {
        return { score: 80, kind: 'prefix' };
      }
    }
    if (qToken.length >= 3 && (compactTarget.includes(qToken) || normTarget.includes(qToken))) {
      return { score: 85, kind: 'prefix' };
    }
  }

  if (qToken.length >= 4) {
    const maxDist = qToken.length >= 7 ? 2 : 1;
    let bestDist = maxDist + 1;
    for (const t of targetTokens) {
      if (t.length < 3) continue;
      const d = editDistance(qToken, t, maxDist);
      if (d < bestDist) bestDist = d;
      if (bestDist === 1) break;
    }
    if (bestDist <= maxDist) {
      return { score: bestDist === 1 ? 65 : 45, kind: 'fuzzy' };
    }
  }

  return { score: 0, kind: 'none' };
}

function searchVideos(videos: any[], rawQuery: string): any[] {
  const trimmed = (rawQuery || '').trim();
  if (!trimmed) return videos;

  const normQuery = normalizeText(trimmed);
  const splitQuery = splitCamelAndNumbers(trimmed);
  const compactQuery = normQuery.replace(/\s+/g, '');

  if (!normQuery && !compactQuery) return videos;

  const allTokens = Array.from(new Set([
    ...normQuery.split(' ').filter(Boolean),
    ...splitQuery.split(' ').filter(Boolean)
  ]));

  const nonStopTokens = normQuery.split(' ').filter(t => t && !STOP_WORDS.has(t));
  const queryTokens = nonStopTokens.length > 0 ? nonStopTokens : normQuery.split(' ').filter(Boolean);
  const expandedQueryTokens = Array.from(new Set([
    ...queryTokens,
    ...allTokens.filter(t => !STOP_WORDS.has(t) && t.length >= 2)
  ]));
  const activeTokens = expandedQueryTokens.length > 0 ? expandedQueryTokens : allTokens;

  const scored: Array<{ video: any; score: number }> = [];

  for (const video of videos) {
    const idx = buildIndex(video);
    let score = 0;
    let directHits = 0;
    let fuzzyHits = 0;
    let relatedHits = 0;

    if (normQuery && idx.normTitle === normQuery) {
      score += 1200;
    } else if (normQuery.length >= 3 && idx.normTitle.includes(normQuery)) {
      score += 900;
    } else if (normQuery.length >= 3 && idx.splitTitle.includes(normQuery)) {
      score += 850;
    }

    if (compactQuery.length >= 3 && idx.compactTitle.includes(compactQuery)) {
      score += 800;
    }

    if (normQuery.length >= 3 && idx.normMeta.includes(normQuery)) {
      score += 450;
    } else if (compactQuery.length >= 3 && idx.compactMeta.includes(compactQuery)) {
      score += 400;
    }

    for (const qToken of queryTokens) {
      const qStem = stemToken(qToken);
      const titleMatch = scoreTokenAgainstTarget(
        qToken, qStem, idx.titleTokens, idx.titleStems, idx.normTitle, idx.compactTitle
      );
      const metaMatch = scoreTokenAgainstTarget(
        qToken, qStem, idx.metaTokens, idx.metaStems, idx.normMeta, idx.compactMeta
      );

      const bestTokenScore = Math.max(titleMatch.score, Math.round(metaMatch.score * 0.75));
      if (bestTokenScore > 0) {
        score += bestTokenScore;
        if (titleMatch.kind === 'fuzzy' && metaMatch.kind !== 'exact' && metaMatch.kind !== 'prefix') {
          fuzzyHits++;
        } else {
          directHits++;
        }
      } else {
        const related = getRelatedTerms(qToken, qStem);
        let bestRelatedScore = 0;
        for (const rel of related) {
          const normRel = normalizeText(rel);
          const compactRel = normRel.replace(/\s+/g, '');
          if (normRel.includes(' ')) {
            if (idx.normTitle.includes(normRel) || idx.compactTitle.includes(compactRel)) {
              bestRelatedScore = Math.max(bestRelatedScore, 60);
            } else if (idx.normMeta.includes(normRel)) {
              bestRelatedScore = Math.max(bestRelatedScore, 45);
            }
          } else {
            const relStem = stemToken(normRel);
            const relTitle = scoreTokenAgainstTarget(
              normRel, relStem, idx.titleTokens, idx.titleStems, idx.normTitle, idx.compactTitle
            );
            const relMeta = scoreTokenAgainstTarget(
              normRel, relStem, idx.metaTokens, idx.metaStems, idx.normMeta, idx.compactMeta
            );
            if (relTitle.kind === 'exact' || relTitle.kind === 'prefix') {
              bestRelatedScore = Math.max(bestRelatedScore, 55);
            } else if (relMeta.kind === 'exact' || relMeta.kind === 'prefix') {
              bestRelatedScore = Math.max(bestRelatedScore, 40);
            }
          }
        }
        if (bestRelatedScore > 0) {
          score += bestRelatedScore;
          relatedHits++;
        }
      }
    }

    const matchesPhraseOrToken = (phrase: string) => {
      if (!phrase) return false;
      if (phrase.includes(' ')) {
        return idx.normTitle.includes(phrase) || idx.normMeta.includes(phrase);
      }
      const pStem = stemToken(phrase);
      return (
        idx.titleTokens.includes(phrase) ||
        idx.titleStems.includes(pStem) ||
        idx.metaTokens.includes(phrase) ||
        idx.metaStems.includes(pStem)
      );
    };

    for (const [topic, expansions] of Object.entries(TOPIC_EXPANSIONS)) {
      if (
        !queryTokens.includes(topic) &&
        ((topic.includes(' ') && normQuery.includes(topic)) ||
          (topic.length >= 4 && normQuery.includes(topic)))
      ) {
        for (const exp of expansions) {
          if (matchesPhraseOrToken(normalizeText(exp))) {
            score += 55;
            relatedHits++;
            break;
          }
        }
      }
    }

    for (const [term, synSet] of BIDIRECTIONAL_MAP.entries()) {
      if (term.includes(' ') && normQuery.includes(term)) {
        for (const syn of synSet) {
          if (matchesPhraseOrToken(normalizeText(syn))) {
            score += 65;
            relatedHits++;
            break;
          }
        }
      }
    }

    for (const subToken of activeTokens) {
      if (!queryTokens.includes(subToken)) {
        const subStem = stemToken(subToken);
        const subMatch = scoreTokenAgainstTarget(
          subToken, subStem, idx.titleTokens, idx.titleStems, idx.normTitle, idx.compactTitle
        );
        if (subMatch.score > 0) {
          score += Math.round(subMatch.score * 0.4);
          if (directHits === 0 && fuzzyHits === 0) directHits++;
        }
      }
    }

    const matchedCount = directHits + fuzzyHits + relatedHits;
    if (matchedCount > 0 && queryTokens.length > 1) {
      const coverage = matchedCount / queryTokens.length;
      score += Math.round(coverage * 200);
      if (directHits === queryTokens.length) {
        score += 250;
      }
    }

    if (score > 0 && (directHits > 0 || fuzzyHits > 0 || relatedHits > 0)) {
      scored.push({ video, score });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const dateA = a.video.dateUploaded ? new Date(a.video.dateUploaded).getTime() : 0;
    const dateB = b.video.dateUploaded ? new Date(b.video.dateUploaded).getTime() : 0;
    return dateB - dateA;
  });

  return scored.map(s => s.video);
}

function generateTokens(videoId: string, tokenKey: string) {
  if (!tokenKey) return "";
  try {
    const expires = Math.floor(Date.now() / 1000) + 86400;
    const hash = crypto.createHash("sha256");
    hash.update(tokenKey + videoId + expires);
    const token = hash.digest("hex");
    return `?token=${token}&expires=${expires}`;
  } catch (e) {
    return "";
  }
}

async function fetchBunnyPage(
  libraryId: string,
  apiKey: string,
  page: number,
  itemsPerPage: number,
  orderBy: string
) {
  const url = new URL(`https://video.bunnycdn.com/library/${libraryId}/videos`);
  url.searchParams.append("page", String(page));
  url.searchParams.append("itemsPerPage", String(itemsPerPage));
  url.searchParams.append("orderBy", orderBy);

  return fetch(url.toString(), {
    headers: {
      "AccessKey": apiKey,
      "Accept": "application/json"
    }
  });
}

async function fetchBunnyCollections(libraryId: string, apiKey: string): Promise<Record<string, string>> {
  const map: Record<string, string> = {};
  try {
    const url = new URL(`https://video.bunnycdn.com/library/${libraryId}/collections`);
    url.searchParams.append("page", "1");
    url.searchParams.append("itemsPerPage", "100");
    const res = await fetch(url.toString(), {
      headers: {
        "AccessKey": apiKey,
        "Accept": "application/json"
      }
    });
    if (res.ok) {
      const data = await res.json();
      for (const col of data.items || []) {
        if (col?.guid && col?.name) {
          map[col.guid] = col.name;
        }
      }
    }
  } catch {
    // Collections are optional
  }
  return map;
}

async function fetchAllLibraryVideos(
  libraryId: string,
  apiKey: string,
  orderBy: string,
  forceRefresh = false
): Promise<{ effectiveLibraryId: string; videos: any[]; collections: Record<string, string>; errorStatus?: number }> {
  const cacheKey = `${libraryId}:${orderBy}`;
  const cached = libraryCache.get(cacheKey);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return {
      effectiveLibraryId: cached.libraryId,
      videos: cached.videos,
      collections: cached.collections
    };
  }

  let effectiveLibraryId = libraryId;
  let page1Res: Response | null = null;

  if (effectiveLibraryId) {
    try {
      page1Res = await fetchBunnyPage(effectiveLibraryId, apiKey, 1, 100, orderBy);
    } catch {}
  }

  if (!page1Res || page1Res.status === 404 || !effectiveLibraryId) {
    try {
      const listRes = await fetch("https://api.bunny.net/videolibrary", {
        headers: {
          "AccessKey": apiKey,
          "Accept": "application/json"
        }
      });

      if (listRes.ok) {
        const listData = await listRes.json();
        const libraries = listData.items || listData || [];
        if (Array.isArray(libraries) && libraries.length > 0) {
          const matched = effectiveLibraryId
            ? libraries.find((l: any) => String(l.Id || l.id) === String(effectiveLibraryId))
            : libraries[0];

          const targetLib = matched || libraries[0];
          effectiveLibraryId = String(targetLib.Id || targetLib.id);
          page1Res = await fetchBunnyPage(effectiveLibraryId, apiKey, 1, 100, orderBy);
        }
      }
    } catch {}
  }

  if (!page1Res || !page1Res.ok) {
    return {
      effectiveLibraryId,
      videos: [],
      collections: {},
      errorStatus: page1Res ? page1Res.status : 400
    };
  }

  const [page1Data, collections] = await Promise.all([
    page1Res.json(),
    fetchBunnyCollections(effectiveLibraryId, apiKey)
  ]);

  const allItems: any[] = [...(page1Data.items || [])];
  const totalItems = Number(page1Data.totalItems || allItems.length);
  const totalPages = Math.min(Math.ceil(totalItems / 100), 20);

  if (totalPages > 1) {
    const pageNumbers = Array.from({ length: totalPages - 1 }, (_, i) => i + 2);
    const extraPages = await Promise.all(
      pageNumbers.map(async (p) => {
        try {
          const r = await fetchBunnyPage(effectiveLibraryId, apiKey, p, 100, orderBy);
          if (r.ok) {
            const d = await r.json();
            return d.items || [];
          }
        } catch {}
        return [];
      })
    );
    for (const items of extraPages) {
      allItems.push(...items);
    }
  }

  libraryCache.set(cacheKey, {
    libraryId: effectiveLibraryId,
    videos: allItems,
    collections,
    fetchedAt: Date.now()
  });

  return { effectiveLibraryId, videos: allItems, collections };
}

export default async function handler(
  req: IncomingMessage & { method?: string; headers: any; url?: string },
  res: ServerResponse & { status?: (code: number) => any; json?: (body: any) => void }
) {
  try {
    const libraryId = "239218";
    const apiKey = "bbd4e23b-2f03-4adf-92786ad883e4-820f-4d47";
    const tokenKey = (req.headers['x-bunny-token-key'] || process.env.BUNNY_TOKEN_KEY || "").toString().trim();
    const cdnHostname = "vz-aaf3ef7a-e4a.b-cdn.net";

    if (!apiKey) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: "Missing Bunny API Key. Please open Settings and enter your Bunny API Key." }));
      return;
    }

    const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const search = urlObj.searchParams.get("search") || "";
    const pageParam = urlObj.searchParams.get("page");
    const itemsPerPageParam = urlObj.searchParams.get("itemsPerPage");
    const orderBy = urlObj.searchParams.get("orderBy") || "date";
    const refresh = urlObj.searchParams.get("refresh") === "true";

    const result = await fetchAllLibraryVideos(libraryId, apiKey, orderBy, refresh);

    if (result.errorStatus) {
      const status = result.errorStatus;
      res.statusCode = status === 401 ? 401 : status;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: `Bunny API error (${status}): Please verify your Library ID and API Key.` }));
      return;
    }

    const { effectiveLibraryId, videos, collections } = result;
    const host = cdnHostname;

    const mappedItems = videos.map((video: any) => {
      const authQuery = generateTokens(video.guid, tokenKey);
      return {
        ...video,
        collectionName: video.collectionId ? (collections[video.collectionId] || '') : '',
        directPlayUrl: `https://iframe.mediadelivery.net/play/${effectiveLibraryId}/${video.guid}${authQuery}`,
        hlsPlaylistUrl: `https://${host}/${video.guid}/playlist.m3u8${authQuery}`,
        thumbnailUrl: `https://${host}/${video.guid}/${video.thumbnailFileName || 'thumbnail.jpg'}${authQuery}`,
        previewAnimationUrl: video.hasPreviewAnimation ? `https://${host}/${video.guid}/preview.webp${authQuery}` : null
      };
    });

    const searchStr = search.trim();
    const filteredItems = searchStr ? searchVideos(mappedItems, searchStr) : mappedItems;

    let finalItems = filteredItems;
    const pageNum = pageParam ? Math.max(1, Number(pageParam) || 1) : 1;
    const limitNum = itemsPerPageParam ? Math.max(1, Number(itemsPerPageParam) || 20) : filteredItems.length;
    if (!searchStr && itemsPerPageParam) {
      const start = (pageNum - 1) * limitNum;
      finalItems = filteredItems.slice(start, start + limitNum);
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({
      totalItems: filteredItems.length,
      currentPage: pageNum,
      itemsPerPage: limitNum,
      libraryId: effectiveLibraryId,
      items: finalItems
    }));
  } catch (err: any) {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: err.message || "Internal server error" }));
  }
}
