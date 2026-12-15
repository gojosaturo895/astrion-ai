import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  checkMemoryRateLimit,
  isUserAccountBanned,
  isValidUuid,
} from "@/lib/security";

export const maxDuration = 60;

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

async function getAuthedClient(request: NextRequest) {
  const authorization = request.headers.get("authorization");
  const token = authorization?.startsWith("Bearer ")
    ? authorization.slice(7)
    : "";

  if (!token) {
    return { error: errorResponse("Please sign in first.", 401), supabase: null, user: null };
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!url || !publishableKey) {
    return { error: errorResponse("Database configuration is missing.", 500), supabase: null, user: null };
  }

  const supabase = createClient(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });

  const { data: authData, error: authError } = await supabase.auth.getUser(token);
  if (authError || !authData.user) {
    return { error: errorResponse("Invalid or expired session.", 401), supabase: null, user: null };
  }

  if (isUserAccountBanned(authData.user)) {
    return { error: errorResponse("This account has been suspended.", 403), supabase: null, user: null };
  }

  return { error: null, supabase, user: authData.user };
}

export async function GET(request: NextRequest) {
  try {
    const { error, supabase, user } = await getAuthedClient(request);
    if (error || !supabase || !user) return error!;

    const rate = checkMemoryRateLimit(`chats-get:${user.id}`, 60, 60_000);
    if (!rate.allowed) {
      return errorResponse("Too many requests. Please slow down.", 429);
    }

    const chatId = request.nextUrl.searchParams.get("id")?.trim() || "";
    if (chatId) {
      if (!isValidUuid(chatId)) {
        return errorResponse("Invalid conversation ID.", 400);
      }

      const { data, error: rowErr } = await supabase
        .from("conversations")
        .select("id, title, messages, updated_at")
        .eq("id", chatId)
        .eq("user_id", user.id)
        .maybeSingle();

      if (rowErr) {
        console.error("Load conversation error:", rowErr);
        return errorResponse("Could not load conversation.", 500);
      }

      if (!data) {
        return errorResponse("Conversation not found.", 404);
      }

      return NextResponse.json({
        id: data.id,
        title: data.title,
        messages: Array.isArray(data.messages) ? data.messages : [],
        updated_at: data.updated_at,
      });
    }

    const { data, error: listErr } = await supabase
      .from("conversations")
      .select("id, title, updated_at")
      .eq("user_id", user.id)
      .order("updated_at", { ascending: false });

    if (listErr) {
      console.error("List conversations error:", listErr);
      return errorResponse("Could not list conversations.", 500);
    }

    return NextResponse.json({ chats: data || [] });
  } catch (err) {
    console.error("/api/chats GET error:", err);
    return errorResponse("Could not load conversation.", 500);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const { error, supabase, user } = await getAuthedClient(request);
    if (error || !supabase || !user) return error!;

    const rate = checkMemoryRateLimit(`chats-del:${user.id}`, 30, 60_000);
    if (!rate.allowed) {
      return errorResponse("Too many delete requests. Please wait.", 429);
    }

    const chatId = request.nextUrl.searchParams.get("id")?.trim() || "";
    if (!isValidUuid(chatId)) {
      return errorResponse("Invalid conversation ID.", 400);
    }

    const { error: delErr } = await supabase
      .from("conversations")
      .delete()
      .eq("id", chatId)
      .eq("user_id", user.id);

    if (delErr) {
      console.error("Delete conversation error:", delErr);
      return errorResponse("Could not delete conversation.", 500);
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("/api/chats DELETE error:", err);
    return errorResponse("Could not delete conversation.", 500);
  }
}
