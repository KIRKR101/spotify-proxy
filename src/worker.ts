export interface Env {
  CLIENT_ID: string;
  CLIENT_SECRET: string;
  REFRESH_TOKEN: string;
}

interface TokenResponse {
  access_token: string;
  expires_in: number;
}

interface SpotifyArtist {
  name: string;
}

interface SpotifyAlbum {
  name: string;
  images: { url: string }[];
}

interface SpotifyTrack {
  name: string;
  artists: SpotifyArtist[];
  album: SpotifyAlbum;
  duration_ms: number;
  uri: string;
}

interface RecentlyPlayedItem {
  track: SpotifyTrack;
}

interface RecentlyPlayedResponse {
  items: RecentlyPlayedItem[];
}

interface CurrentlyPlayingResponse {
  is_playing: boolean;
  progress_ms: number;
  item: SpotifyTrack;
}

interface Track {
  isPlaying: boolean;
  title: string;
  artist: string;
  album: string;
  albumArt: string;
  progress: number;
  duration: number;
  uri: string;
}

const CORS_ORIGIN = "https://kirkr.xyz";

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": CORS_ORIGIN,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
}

function corsResponse(body: unknown, status = 200): Response {
  const response = new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders() },
  });
  return response;
}

let accessToken: string | null = null;
let tokenExpiry = 0;

async function getAccessToken(env: Env): Promise<string> {
  if (accessToken && Date.now() < tokenExpiry) {
    return accessToken;
  }

  const basic = btoa(`${env.CLIENT_ID}:${env.CLIENT_SECRET}`);

  const response = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: `grant_type=refresh_token&refresh_token=${env.REFRESH_TOKEN}`,
  });

  if (!response.ok) {
    const errorText = await response.text();
    console.error("Token refresh failed:", response.status, errorText);
    throw new Error("Failed to refresh token");
  }

  const data = await response.json() as TokenResponse;
  accessToken = data.access_token;
  tokenExpiry = Date.now() + data.expires_in * 1000;

  console.log("Access token refreshed successfully");
  return accessToken;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (!env.CLIENT_ID || !env.CLIENT_SECRET || !env.REFRESH_TOKEN) {
      return corsResponse({ error: "Missing environment variables!" }, 500);
    }

    const url = new URL(request.url);
    const path = url.pathname;

    if (path === "/health") {
      return corsResponse({
        status: "ok",
        timestamp: new Date().toISOString(),
      });
    }

    if (path === "/api/now-playing") {
      try {
        console.log("Fetching now playing...");
        const token = await getAccessToken(env);

        const response = await fetch(
          "https://api.spotify.com/v1/me/player/currently-playing",
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
          }
        );

        console.log("Spotify API response status:", response.status);

        if (response.status === 204 || response.status === 404) {
          console.log("Nothing currently playing, fetching recently played...");

          const recentlyPlayedResponse = await fetch(
            `https://api.spotify.com/v1/me/player/recently-played?limit=1&before=${Date.now()}`,
            {
              headers: {
                Authorization: `Bearer ${token}`,
              },
            }
          );

          if (!recentlyPlayedResponse.ok) {
            return corsResponse({ isPlaying: false });
          }

          const recentlyPlayedData = await recentlyPlayedResponse.json() as RecentlyPlayedResponse;

          if (
            !recentlyPlayedData ||
            !recentlyPlayedData.items ||
            recentlyPlayedData.items.length === 0
          ) {
            return corsResponse({ isPlaying: false });
          }

          const lastPlayedTrack = recentlyPlayedData.items[0].track;
          const images = lastPlayedTrack.album.images;

          const track: Track = {
            isPlaying: false,
            title: lastPlayedTrack.name,
            artist: lastPlayedTrack.artists
              .map((artist: { name: string }) => artist.name)
              .join(", "),
            album: lastPlayedTrack.album.name,
            albumArt: images?.[images.length - 1]?.url || "",
            progress: 0,
            duration: lastPlayedTrack.duration_ms,
            uri: lastPlayedTrack.uri,
          };

          console.log("Last played track:", track.title, "by", track.artist);
          return corsResponse(track);
        }

        if (!response.ok) {
          const errorText = await response.text();
          console.error("Spotify API error:", response.status, errorText);
          return corsResponse(
            { error: "Spotify API error", details: errorText },
            response.status
          );
        }

        const data = await response.json() as CurrentlyPlayingResponse;

        if (!data || !data.item) {
          return corsResponse({ isPlaying: false });
        }

        const images = data.item.album.images;

        const track: Track = {
          isPlaying: data.is_playing,
          title: data.item.name,
          artist: data.item.artists
            .map((artist: { name: string }) => artist.name)
            .join(", "),
          album: data.item.album.name,
          albumArt: images?.[images.length - 1]?.url || "",
          progress: data.progress_ms,
          duration: data.item.duration_ms,
          uri: data.item.uri,
        };

        console.log("Track:", track.title, "by", track.artist);
        return corsResponse(track);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown error";
        console.error("Error in /api/now-playing:", message);
        return corsResponse(
          { error: "Internal server error", message },
          500
        );
      }
    }

    return corsResponse("Not Found", 404);
  },
};