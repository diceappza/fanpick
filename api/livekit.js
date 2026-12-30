import { AccessToken, RoomServiceClient } from "livekit-server-sdk";

export default async function handler(req, res) {
  // GET /api/livekit -> sends public config to the page
  if (req.method === "GET") {
    res.setHeader("Cache-Control", "s-maxage=60, stale-while-revalidate=300");
    return res.status(200).json({
      SUPABASE_URL: process.env.SUPABASE_URL || "",
      SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY || "",
      LIVEKIT_WS_URL: process.env.LIVEKIT_WS_URL || ""
    });
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const {
    room: rawRoom = "nye-2026",
    role = "winner",
    name = "Fan"
  } = req.body || {};

  const roomName = rawRoom.startsWith("greenroom-")
    ? rawRoom
    : `greenroom-${rawRoom}`;

  const wsUrl = process.env.LIVEKIT_WS_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;

  if (!wsUrl || !apiKey || !apiSecret) {
    return res.status(500).json({
      error: "Missing LIVEKIT_WS_URL, LIVEKIT_API_KEY, or LIVEKIT_API_SECRET"
    });
  }

  const httpUrl = wsUrl
    .replace(/^wss:\/\//i, "https://")
    .replace(/^ws:\/\//i, "http://");

  const svc = new RoomServiceClient(httpUrl, apiKey, apiSecret);

  // Automatically create the Green Room if it does not exist yet
  try {
    await svc.createRoom({
      name: roomName,
      emptyTimeout: 300,
      departureTimeout: 30,
      maxParticipants: 20
    });
  } catch (_) {
    // Already exists -> ignore
  }

  const identity = `${role}-${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;

  const at = new AccessToken(apiKey, apiSecret, {
    identity,
    name,
    ttl: "2h"
  });

  at.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canSubscribe: true
  });

  return res.status(200).json({
    token: await at.toJwt(),
    roomName,
    wsUrl
  });
}
