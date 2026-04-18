export interface Env {
    CLIENT_ID: string;
    CLIENT_SECRET: string;
    REFRESH_TOKEN: string;
}

interface TokenResponse {
    access_token: string;
    expires_in: number;
}

interface SpotifyExternalUrls {
    spotify: string;
}

interface SpotifyArtist {
    name: string;
    external_urls: SpotifyExternalUrls;
}

interface SpotifyImage {
    url: string;
    height?: number;
    width?: number;
}

interface SpotifyAlbum {
    name: string;
    images: SpotifyImage[];
    external_urls: SpotifyExternalUrls;
}

interface SpotifyTrack {
    name: string;
    artists: SpotifyArtist[];
    album: SpotifyAlbum;
    duration_ms: number;
    uri: string;
    external_urls: SpotifyExternalUrls;
}

interface RecentlyPlayedItem {
    track: SpotifyTrack;
    played_at: string;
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
    artistUrl: string;
    album: string;
    images: SpotifyImage[];
    progress: number;
    duration: number;
    uri: string;
    songUrl: string;
    playedAt?: string;
}

const ALLOWED_ORIGINS = [
    "https://kirkr.xyz",
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:4173",
    "http://localhost:3000"
];

function corsHeaders(requestOrigin: string | null) {
    const origin = ALLOWED_ORIGINS.includes(requestOrigin || "") 
        ? requestOrigin 
        : "https://kirkr.xyz";

    return {
        "Access-Control-Allow-Origin": origin as string,
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
    };
}

function corsResponse(body: unknown, requestOrigin: string | null, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json", ...corsHeaders(requestOrigin) },
    });
}

let accessToken: string | null = null;
let tokenExpiry = 0;

async function getAccessToken(env: Env): Promise<string> {
    const cachedToken = accessToken;
    if (cachedToken && Date.now() < tokenExpiry) {
        return cachedToken;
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

    const data = (await response.json()) as TokenResponse;

    const newToken = data.access_token;
    accessToken = newToken;
    tokenExpiry = Date.now() + data.expires_in * 1000 - 5000;

    console.log("Access token refreshed successfully");
    return newToken;
}

export default {
    async fetch(request: Request, env: Env): Promise<Response> {
        const origin = request.headers.get("Origin");

        if (request.method === "OPTIONS") {
            return new Response(null, { status: 204, headers: corsHeaders(origin) });
        }

        if (!env.CLIENT_ID || !env.CLIENT_SECRET || !env.REFRESH_TOKEN) {
            return corsResponse(
                { error: "Missing environment variables!" },
                origin,
                500,
            );
        }

        const url = new URL(request.url);
        const path = url.pathname;

        if (path === "/health") {
            return corsResponse({
                status: "ok",
                timestamp: new Date().toISOString(),
            }, origin);
        }

        if (path === "/api/now-playing") {
            try {
                console.log("Fetching now playing...");
                const token = await getAccessToken(env);

                const response = await fetch(
                    "https://api.spotify.com/v1/me/player/currently-playing",
                    {
                        headers: { Authorization: `Bearer ${token}` },
                    },
                );

                // 204 No Content or 404 means nothing is currently playing
                if (response.status === 204 || response.status === 404) {
                    console.log(
                        "Nothing currently playing, fetching recently played...",
                    );

                    const recentlyPlayedResponse = await fetch(
                        `https://api.spotify.com/v1/me/player/recently-played?limit=1`,
                        {
                            headers: { Authorization: `Bearer ${token}` },
                        },
                    );

                    if (!recentlyPlayedResponse.ok) {
                        return corsResponse({ isPlaying: false }, origin);
                    }

                    const recentlyPlayedData =
                        (await recentlyPlayedResponse.json()) as RecentlyPlayedResponse;

                    if (!recentlyPlayedData?.items?.length) {
                        return corsResponse({ isPlaying: false }, origin);
                    }

                    const lastPlayedItem = recentlyPlayedData.items[0];
                    const lastPlayedTrack = lastPlayedItem.track;

                    const track: Track = {
                        isPlaying: false,
                        title: lastPlayedTrack.name,
                        artist: lastPlayedTrack.artists
                            .map((a) => a.name)
                            .join(", "),
                        artistUrl: lastPlayedTrack.artists[0]?.external_urls?.spotify || "",
                        album: lastPlayedTrack.album.name,
                        images: lastPlayedTrack.album.images || [],
                        progress: 0,
                        duration: lastPlayedTrack.duration_ms,
                        uri: lastPlayedTrack.uri,
                        songUrl: lastPlayedTrack.external_urls?.spotify || "",
                        playedAt: lastPlayedItem.played_at,
                    };

                    console.log(
                        "Last played track:",
                        track.title,
                        "by",
                        track.artist,
                    );
                    return corsResponse(track, origin);
                }

                if (!response.ok) {
                    const errorText = await response.text();
                    console.error(
                        "Spotify API error:",
                        response.status,
                        errorText,
                    );
                    return corsResponse(
                        { error: "Spotify API error", details: errorText },
                        origin,
                        response.status,
                    );
                }

                const data =
                    (await response.json()) as CurrentlyPlayingResponse;

                if (!data || !data.item) {
                    return corsResponse({ isPlaying: false }, origin);
                }

                const track: Track = {
                    isPlaying: data.is_playing,
                    title: data.item.name,
                    artist: data.item.artists.map((a) => a.name).join(", "),
                    artistUrl: data.item.artists[0]?.external_urls?.spotify || "",
                    album: data.item.album.name,
                    images: data.item.album.images || [],
                    progress: data.progress_ms,
                    duration: data.item.duration_ms,
                    uri: data.item.uri,
                    songUrl: data.item.external_urls?.spotify || "",
                };

                console.log("Track:", track.title, "by", track.artist);
                return corsResponse(track, origin);
            } catch (error) {
                const message =
                    error instanceof Error ? error.message : "Unknown error";
                console.error("Error in /api/now-playing:", message);
                return corsResponse(
                    { error: "Internal server error", message },
                    origin,
                    500,
                );
            }
        }

        return corsResponse({ error: "Not Found" }, origin, 404);
    },
};