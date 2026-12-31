import { AccessToken, RoomServiceClient } from "livekit-server-sdk";

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/i;
const ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;

function sanitizeSlug(raw) {
  const s = String(raw || "nye-2026").trim();
  return SLUG_RE.test(s) ? s : "nye-2026";
}

function cleanSupabaseUrl(raw) {
  return String(raw || "").trim().replace(/\/+$/, "");
}

function cleanWsUrl(raw) {
  return String(raw || "").trim().replace(/^=+/, "").replace(/\/+$/, "");
}

async function isVerifiedWinner(submissionId, passCode) {
  if (!submissionId || !ID_RE.test(String(submissionId))) return false;

  const supabaseUrl = cleanSupabaseUrl(process.env.SUPABASE_URL);
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY;

  if (!supabaseUrl || !key) return false;

  const url =
    `${supabaseUrl}/rest/v1/submissions` +
    `?id=eq.${encodeURIComponent(submissionId)}` +
    `&select=id,status,pass_code&limit=1`;

  try {
    const res = await fetch(url, {
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        Accept: "application/json"
      }
    });
    if (!res.ok) return false;

    const rows = await res.json();
    if (!Array.isArray(rows) || rows.length === 0) return false;

    const row = rows[0];
    if (row.status !== "winner") return false;

    if (row.pass_code && String(passCode || "") !== String(row.pass_code)) {
      return false;
    }
    return true;
  } catch (_) {
    return false;
  }
}

export default async function handler(req, res) {
  const wsUrl = cleanWsUrl(process.env.LIVEKIT_WS_URL);

  // Public runtime config only (no secrets)
  if (req.method === "GET") {
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=300");
    return res.status(200).json({
      SUPABASE_URL: cleanSupabaseUrl(process.env.SUPABASE_URL),
      SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY || "",
      LIVEKIT_WS_URL: wsUrl
    });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;

  if (!wsUrl || !apiKey || !apiSecret) {
    return res.status(500).json({
      error: "Missing LIVEKIT_WS_URL, LIVEKIT_API_KEY, or LIVEKIT_API_SECRET"
    });
  }

  const body = req.body || {};
  const slug = sanitizeSlug(body.room || "nye-2026");
  const roomName = `greenroom-${slug}`;

  const submissionId = body.submission_id || "";
  const passCode = body.pass_code || "";
  const displayName = String(body.name || "Winner").trim().slice(0, 40) || "Winner";

  const hostSecret = req.headers["x-host-secret"];
  const isHost =
    Boolean(process.env.HOST_SECRET) &&
    hostSecret === process.env.HOST_SECRET;

  const role = isHost ? "host" : "winner";

  if (!isHost) {
    const verified = await isVerifiedWinner(submissionId, passCode);
    if (!verified) {
      return res.status(403).json({
        error: "Unauthorized: winner verification failed"
      });
    }
  }

  const httpUrl = wsUrl
    .replace(/^wss:\/\//i, "https://")
    .replace(/^ws:\/\//i, "http://");

  const svc = new RoomServiceClient(httpUrl, apiKey, apiSecret);

  try {
    await svc.createRoom({
      name: roomName,
      emptyTimeout: 300,
      departureTimeout: 30,
      maxParticipants: 20
    });
  } catch (_) {
    // Room already exists — safe to ignore
  }

  const identity = `${role}-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;

  const at = new AccessToken(apiKey, apiSecret, {
    identity,
    name: displayName,
    ttl: "45m"
  });

  at.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canSubscribe: true,
    canPublishData: false
  });

  return res.status(200).json({
    token: await at.toJwt(),
    roomName,
    wsUrl
  });
}
