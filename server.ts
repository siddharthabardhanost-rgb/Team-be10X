import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import crypto from "crypto";
import { searchVideos } from "./src/lib/videoSearch";

const app = express();
const PORT = 3000;

app.use(express.json());

interface CachedLibraryData {
  libraryId: string;
  videos: any[];
  collections: Record<string, string>;
  fetchedAt: number;
}

const libraryCache = new Map<string, CachedLibraryData>();
const CACHE_TTL_MS = 60 * 1000;

function getBunnyConfig(req: express.Request) {
  const libraryId = "239218";
  const apiKey = "bbd4e23b-2f03-4adf-92786ad883e4-820f-4d47";
  const tokenKey = ((req.headers['x-bunny-token-key'] as string) || process.env.BUNNY_TOKEN_KEY || "").trim();
  const cdnHostname = "vz-aaf3ef7a-e4a.b-cdn.net";
  return { libraryId, apiKey, tokenKey, cdnHostname };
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
    // Collections are optional enrichment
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
    } catch {
      // will try library list fallback
    }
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
    } catch {
      // fallback error
    }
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
        } catch {
          // ignore partial page error
        }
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

// Search videos
app.get("/api/videos", async (req, res) => {
  try {
    const { libraryId, apiKey, tokenKey, cdnHostname } = getBunnyConfig(req);
    const { search = "", page, itemsPerPage, orderBy = "date", refresh } = req.query;
    
    if (!apiKey) {
      return res.status(400).json({ error: "Missing Bunny API Key. Please open Settings and enter your Bunny API Key." });
    }

    const result = await fetchAllLibraryVideos(
      libraryId,
      apiKey,
      String(orderBy),
      refresh === "true"
    );

    if (result.errorStatus) {
      const status = result.errorStatus;
      if (status === 401 || status === 403) {
        return res.status(401).json({ error: "Bunny Stream authentication failed. Please check your Library ID and API Access Key." });
      }
      return res.status(status).json({ error: `Bunny API error (${status}): Please verify your Library ID and API Key.` });
    }

    const { effectiveLibraryId, videos, collections } = result;
    const host = cdnHostname;

    const mappedItems = videos.map((video: any) => {
      const authQuery = generateTokens(video.guid, tokenKey);
      const directPlayUrl = `https://iframe.mediadelivery.net/play/${effectiveLibraryId}/${video.guid}${authQuery}`;
      const hlsPlaylistUrl = `https://${host}/${video.guid}/playlist.m3u8${authQuery}`;
      const thumbnailUrl = `https://${host}/${video.guid}/${video.thumbnailFileName || 'thumbnail.jpg'}${authQuery}`;
      const previewAnimationUrl = video.hasPreviewAnimation 
        ? `https://${host}/${video.guid}/preview.webp${authQuery}` 
        : null;

      return {
        ...video,
        collectionName: video.collectionId ? (collections[video.collectionId] || '') : '',
        directPlayUrl,
        hlsPlaylistUrl,
        thumbnailUrl,
        previewAnimationUrl
      };
    });

    const searchStr = String(search || "").trim();
    const filteredItems = searchStr ? searchVideos(mappedItems, searchStr) : mappedItems;

    // Respect explicit pagination if requested, otherwise return full matched/library set
    let finalItems = filteredItems;
    const pageNum = page ? Math.max(1, Number(page) || 1) : 1;
    const limitNum = itemsPerPage ? Math.max(1, Number(itemsPerPage) || 20) : filteredItems.length;
    if (!searchStr && itemsPerPage) {
      const start = (pageNum - 1) * limitNum;
      finalItems = filteredItems.slice(start, start + limitNum);
    }

    return res.json({
      totalItems: filteredItems.length,
      currentPage: pageNum,
      itemsPerPage: limitNum,
      libraryId: effectiveLibraryId,
      items: finalItems
    });
    
  } catch (err: any) {
    return res.status(500).json({ error: err.message || "Internal server error" });
  }
});

// Test connection
app.get("/api/status", async (req, res) => {
  try {
    const { libraryId, apiKey } = getBunnyConfig(req);
    if (!apiKey) {
      return res.status(400).json({ 
        success: false, 
        connected: false, 
        message: "Missing API Key in configuration." 
      });
    }

    let success = false;
    let message = "";

    // Test via video library videos endpoint
    if (libraryId) {
      try {
        const url = `https://video.bunnycdn.com/library/${libraryId}/videos?page=1&itemsPerPage=1`;
        const response = await fetch(url, {
          headers: {
            "AccessKey": apiKey,
            "Accept": "application/json"
          }
        });
        if (response.ok) {
          success = true;
          message = "Bunny Stream connection successful.";
        } else if (response.status === 401 || response.status === 403) {
          return res.status(401).json({ 
            success: false, 
            connected: false, 
            message: "Bunny Stream authentication failed. Please check your Library ID and API Access Key." 
          });
        }
      } catch (e) {
        // ignore and try fallback
      }
    }

    // If not successful yet, test via api.bunny.net/videolibrary
    if (!success) {
      try {
        const listUrl = `https://api.bunny.net/videolibrary`;
        const listRes = await fetch(listUrl, {
          headers: {
            "AccessKey": apiKey,
            "Accept": "application/json"
          }
        });
        if (listRes.ok) {
          success = true;
          message = "Bunny Stream connection successful.";
        } else if (listRes.status === 401 || listRes.status === 403) {
          return res.status(401).json({ 
            success: false, 
            connected: false, 
            message: "Bunny Stream authentication failed. Please check your Library ID and API Access Key." 
          });
        } else {
          message = "Bunny Stream authentication failed. Please check your Library ID and API Access Key.";
        }
      } catch (e) {
        message = "Bunny Stream authentication failed. Please check your Library ID and API Access Key.";
      }
    }

    if (success) {
      return res.json({ 
        success: true, 
        connected: true, 
        message: "Bunny Stream connection successful." 
      });
    } else {
      return res.status(401).json({ 
        success: false, 
        connected: false, 
        message: message || "Bunny Stream authentication failed. Please check your Library ID and API Access Key." 
      });
    }
  } catch (err: any) {
    return res.status(500).json({ 
      success: false, 
      connected: false, 
      message: "Unable to connect to Bunny Stream.", 
      error: "Internal server error during connection test" 
    });
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

if (process.env.VERCEL !== "1") {
  startServer();
}

export default app;
