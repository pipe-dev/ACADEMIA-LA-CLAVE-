import { NextResponse } from 'next/server';
import { getAuthUser } from '@/lib/authSession';
import { checkRateLimitDistributed } from '@/lib/securityService';



const LRCLIB_USER_AGENT = 'AfinApp-MusicPlayer/2.0 (https://afinapp.com; contact: soporte@afinapp.com)';

function cleanName(str: string): string {
  return (str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    // Solo guiones separadores ("Tema - En vivo"): "Jay-Z" o "Anti-Hero" llevan el guion en el nombre
    .replace(/\s*(?:\s[-–—]|[-–—]\s|\|).*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isDistinctiveTitle(title: string): boolean {
  const stopwords = new Set(['con', 'por', 'para', 'una', 'uno', 'los', 'las', 'les', 'del', 'que', 'sin', 'mas', 'pero', 'como']);
  const clean = cleanName(title).toLowerCase();
  const words = clean.split(/\s+/).filter(w => w.length > 2 && !stopwords.has(w));
  return words.length >= 2 || clean.length >= 14;
}

export async function GET(request: Request) {
  const authUser = await getAuthUser(request);
  if (!authUser) {
    return NextResponse.json({ error: 'No autenticado.' }, { status: 401 });
  }

  const rate = await checkRateLimitDistributed(`lyrics_${authUser.id}`, 60, 60000);
  if (!rate.allowed) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429 });
  }

  const { searchParams } = new URL(request.url);
  const q = searchParams.get('q')?.slice(0, 150) || null;
  const track_name = (searchParams.get('track_name') || searchParams.get('title'))?.slice(0, 150) || null;
  const artist_name = (searchParams.get('artist_name') || searchParams.get('artist'))?.slice(0, 150) || null;
  
  if (!q && !track_name) {
    return NextResponse.json({ error: "Missing query or track_name" }, { status: 400 });
  }

  const cacheHeaders = {
    'Cache-Control': 'private, no-store'
  };

  const cleanTitle = cleanName(track_name || q || '');
  const cleanArtist = cleanName(artist_name || '');

  // Función de petición rápida con User-Agent verificado de LRCLIB
  const fetchData = async (url: string, headers: Record<string, string> = {}): Promise<{ status: number; data: string }> => {
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent': LRCLIB_USER_AGENT,
          'Accept': 'application/json, text/plain, text/html, */*',
          ...headers
        },
        signal: AbortSignal.timeout(4500)
      });
      const data = await res.text();
      return { status: res.status, data };
    } catch {
      return { status: 500, data: '' };
    }
  };

  try {
    // 1. Extraer variantes de artistas si es dueto o colaboración ("A & B", "A feat B")
    const artistsToTry: string[] = [];
    if (cleanArtist) {
      artistsToTry.push(cleanArtist);
      const splitArtists = cleanArtist
        .split(/&|,|\/|\bfeat\.?\b|\bft\.?\b|\by\b/i)
        .map(a => a.trim())
        .filter(a => a.length > 2 && a !== cleanArtist);
      artistsToTry.push(...splitArtists);
    }

    let plainFallback: any = null;

    // Helper para ordenar candidatos priorizando aquellos con letra sincronizada (syncedLyrics)
    const prioritizeSynced = (list: any[]): any[] => {
      return [...list].sort((a, b) => {
        const aSync = a?.syncedLyrics && a.syncedLyrics.trim().length > 10 ? 1 : 0;
        const bSync = b?.syncedLyrics && b.syncedLyrics.trim().length > 10 ? 1 : 0;
        return bSync - aSync;
      });
    };

    // 2. Intentar coincidencia directa 100% en LRCLIB /api/get
    if (cleanTitle && artistsToTry.length > 0) {
      for (const art of artistsToTry) {
        const lrclibGetUrl = `https://lrclib.net/api/get?track_name=${encodeURIComponent(cleanTitle)}&artist_name=${encodeURIComponent(art)}`;
        const getRes = await fetchData(lrclibGetUrl);

        if (getRes.status === 200 && getRes.data) {
          try {
            const exactTrack = JSON.parse(getRes.data);
            if (exactTrack?.syncedLyrics && exactTrack.syncedLyrics.trim().length > 10) {
              // Si /api/get ya incluye letra sincronizada, es el match perfecto instantáneo
              return NextResponse.json([exactTrack], { headers: cacheHeaders });
            } else if (exactTrack?.plainLyrics && !plainFallback) {
              // Si solo tiene letra estática, guardarla como respaldo pero NO detenernos aquí:
              // buscaremos si en /api/search existe otra versión de la canción con letra sincronizada
              plainFallback = exactTrack;
            }
          } catch (e) {
            console.error("LRCLIB /api/get parse error", e);
          }
        }
      }

      // 3. Búsqueda específica por track_name Y artist_name
      for (const art of artistsToTry.slice(0, 2)) {
        const lrclibSearchSpecificUrl = `https://lrclib.net/api/search?track_name=${encodeURIComponent(cleanTitle)}&artist_name=${encodeURIComponent(art)}`;
        const specificRes = await fetchData(lrclibSearchSpecificUrl);

        if (specificRes.status === 200 && specificRes.data) {
          try {
            const json = JSON.parse(specificRes.data);
            if (Array.isArray(json) && json.length > 0) {
              const sorted = prioritizeSynced(json);
              // Si encontramos candidatos y al menos uno tiene sincronizada (o no teníamos fallback), retornar
              if (sorted.some((it: any) => it.syncedLyrics && it.syncedLyrics.trim().length > 10) || !plainFallback) {
                return NextResponse.json(sorted, { headers: cacheHeaders });
              }
            }
          } catch (e) {
            console.error("LRCLIB specific search error", e);
          }
        }
      }

      // 4. Búsqueda combinada "Artista Título"
      const combinedQuery = `${artistsToTry[0]} ${cleanTitle}`;
      const lrclibCombinedUrl = `https://lrclib.net/api/search?q=${encodeURIComponent(combinedQuery)}`;
      const combinedRes = await fetchData(lrclibCombinedUrl);

      if (combinedRes.status === 200 && combinedRes.data) {
        try {
          const json = JSON.parse(combinedRes.data);
          if (Array.isArray(json) && json.length > 0) {
            const sorted = prioritizeSynced(json);
            if (sorted.some((it: any) => it.syncedLyrics && it.syncedLyrics.trim().length > 10) || !plainFallback) {
              return NextResponse.json(sorted, { headers: cacheHeaders });
            }
          }
        } catch (e) {
          console.error("LRCLIB combined search error", e);
        }
      }
    }

    // 5. Búsqueda por título si no se proveyó artista O si el título es distintivo
    if (cleanTitle && (!cleanArtist || isDistinctiveTitle(cleanTitle))) {
      const matchTrackName = (item: any): boolean => {
        if (!item || !item.trackName) return false;
        const it = cleanName(item.trackName).toLowerCase();
        const ct = cleanTitle.toLowerCase();
        return it === ct || it.includes(ct) || ct.includes(it);
      };

      const lrclibUrl = `https://lrclib.net/api/search?track_name=${encodeURIComponent(cleanTitle)}`;
      const lrcRes = await fetchData(lrclibUrl);

      if (lrcRes.status === 200 && lrcRes.data) {
        try {
          const json = JSON.parse(lrcRes.data);
          if (Array.isArray(json) && json.length > 0) {
            const matches = prioritizeSynced(json.filter(matchTrackName));
            if (matches.length > 0) {
              if (matches.some((it: any) => it.syncedLyrics && it.syncedLyrics.trim().length > 10) || !plainFallback) {
                return NextResponse.json(matches, { headers: cacheHeaders });
              }
            }
          }
        } catch (e) {
          console.error("LRCLIB track_name search error", e);
        }
      }

      // Búsqueda q con solo el título si track_name no arrojó resultados
      const lrclibGeneralUrl = `https://lrclib.net/api/search?q=${encodeURIComponent(cleanTitle)}`;
      const lrcGenRes = await fetchData(lrclibGeneralUrl);

      if (lrcGenRes.status === 200 && lrcGenRes.data) {
        try {
          const json = JSON.parse(lrcGenRes.data);
          if (Array.isArray(json) && json.length > 0) {
            const matches = prioritizeSynced(json.filter(matchTrackName));
            if (matches.length > 0) {
              if (matches.some((it: any) => it.syncedLyrics && it.syncedLyrics.trim().length > 10) || !plainFallback) {
                return NextResponse.json(matches, { headers: cacheHeaders });
              }
            }
          }
        } catch (e) {
          console.error("LRCLIB general search error", e);
        }
      }
    }

    // 5.5 Si encontramos una letra estática exacta previa en /api/get y no hubo versión sincronizada, usarla antes de Genius
    if (plainFallback) {
      return NextResponse.json([plainFallback], { headers: cacheHeaders });
    }

    // 6. Fallback a Genius para letras estáticas (con User-Agent y timeout seguro)
    if (cleanTitle) {
      try {
        const geniusQuery = cleanArtist ? `${cleanArtist} ${cleanTitle}`.trim() : cleanTitle;
        const geniusSearchUrl = `https://genius.com/api/search/multi?q=${encodeURIComponent(geniusQuery)}`;
        const geniusRes = await fetchData(geniusSearchUrl, {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
        });

        if (geniusRes.status === 200 && geniusRes.data && geniusRes.data.startsWith('{')) {
          const geniusData = JSON.parse(geniusRes.data);
          const sections = geniusData.response?.sections || [];
          let hitPath = null;
          let hitTitle = cleanTitle;
          let hitArtist = cleanArtist;

          for (const sec of sections) {
            if (sec.type === 'song' && Array.isArray(sec.hits) && sec.hits.length > 0) {
              const topHit = sec.hits[0].result;
              const candArtist = (topHit.artist_names || '').toLowerCase();
              const isMatch = !cleanArtist || 
                candArtist.includes(cleanArtist.toLowerCase()) || 
                cleanArtist.toLowerCase().includes(candArtist) ||
                isDistinctiveTitle(cleanTitle);

              if (isMatch) {
                hitPath = topHit.path;
                hitTitle = topHit.title || cleanTitle;
                hitArtist = topHit.artist_names || cleanArtist;
                break;
              }
            }
          }

          if (typeof hitPath === 'string' && hitPath.startsWith('/') && !hitPath.startsWith('//')) {
            const songPageRes = await fetchData(`https://genius.com${hitPath}`, {
              'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
            });
            if (songPageRes.status === 200 && songPageRes.data) {
              const html = songPageRes.data;
              const containers = html.match(/data-lyrics-container="true"[^>]*>([\s\S]*?)<\/div>/g);
              if (containers && containers.length > 0) {
                let text = containers.map((c: string) => {
                  return c
                    .replace(/^<div[^>]*>/i, '')
                    .replace(/^[^>]*>/, '')
                    .replace(/<\/div>$/i, '')
                    .replace(/<br\s*\/?>/gi, '\n')
                    .replace(/<\/p>/gi, '\n')
                    .replace(/<[^>]+>/g, '')
                    .replace(/&#x27;/g, "'")
                    .replace(/&amp;/g, '&')
                    .replace(/&quot;/g, '"');
                }).join('\n\n');

                text = text.replace(/^\d+\s+Contributors[\s\S]*?(Lyrics)?/i, '').trim();
                text = text.replace(/^Translations[\s\S]*?(Lyrics)?/i, '').trim();

                if (text && text.length > 20) {
                  return NextResponse.json([{
                    id: Date.now(),
                    trackName: hitTitle,
                    artistName: hitArtist,
                    albumName: '',
                    duration: 0,
                    instrumental: false,
                    plainLyrics: text,
                    syncedLyrics: null
                  }], { headers: cacheHeaders });
                }
              }
            }
          }
        }
      } catch (geniusErr) {
        console.error("Genius search error", geniusErr);
      }
    }

    return NextResponse.json({ error: "No lyrics found globally" }, { status: 404 });
  } catch (error: any) {
    console.error("Lyrics API proxy error:", error);
    return NextResponse.json({ error: "Error interno al buscar letras." }, { status: 500 });
  }
}
