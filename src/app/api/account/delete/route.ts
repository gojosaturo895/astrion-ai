import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  checkMemoryRateLimit,
  readJsonBodySafe,
  RequestValidationError,
} from "@/lib/security";

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: NextRequest) {
  try {
    const authorization = request.headers.get("authorization");
    const token = authorization?.startsWith("Bearer ")
      ? authorization.slice(7)
      : "";

    if (!token) {
      return errorResponse("Please sign in first.", 401);
    }

    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
    const serviceKey =
      process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;

    if (!url || !publishableKey || !serviceKey) {
      return errorResponse("Server account configuration is missing.", 500);
    }

    const body = await readJsonBodySafe(request, 8 * 1024);
    const confirmation = String(body.confirmation || "").trim().toUpperCase();
    if (confirmation !== "DELETE") {
      return errorResponse('Please type "DELETE" to confirm.', 400);
    }

    const supabaseUser = createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });

    const { data: authData, error: authError } =
      await supabaseUser.auth.getUser(token);
    if (authError || !authData.user) {
      return errorResponse("Invalid or expired session.", 401);
    }

    const userId = authData.user.id;
    const rl = checkMemoryRateLimit(`delete-account:${userId}`, 5, 60_000);
    if (!rl.allowed) {
      return errorResponse("Too many requests. Please wait a moment.", 429);
    }

    const supabaseAdmin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    // Delete all user conversations first
    const { error: convErr } = await supabaseAdmin
      .from("conversations")
      .delete()
      .eq("user_id", userId);

    if (convErr) {
      console.error("Account deletion conversations cleanup error:", convErr);
      return errorResponse("Could not delete saved conversations.", 500);
    }

    // Delete auth user record
    const { error: userErr } = await supabaseAdmin.auth.admin.deleteUser(userId);
    if (userErr) {
      console.error("Account deletion auth user error:", userErr);
      return errorResponse("Could not delete account.", 500);
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    if (err instanceof RequestValidationError) {
      return errorResponse(err.message, err.status);
    }
    console.error("Delete account API error:", err);
    return errorResponse("Account deletion failed.", 500);
  }
}
