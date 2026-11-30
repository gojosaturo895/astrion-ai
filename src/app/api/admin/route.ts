import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { isUserVideoPro } from "@/lib/billing";

type Message = {
  role: "user" | "assistant";
  content: string;
};

type ConversationRow = {
  id: string;
  user_id: string;
  title: string;
  messages: Message[];
  created_at: string;
  updated_at: string;
};

type RateLimitRow = {
  user_id: string;
  window_started_at: string;
  request_count: number;
};

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function GET(request: NextRequest) {
  const authorization = request.headers.get("authorization");
  try {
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
    const adminEmailsRaw = process.env.ADMIN_EMAILS || "";

    if (!url || !publishableKey) {
      return errorResponse("Supabase configuration is missing.", 500);
    }

    const supabaseUserClient = createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: authData, error: authError } =
      await supabaseUserClient.auth.getUser(token);

    if (authError || !authData.user) {
      return errorResponse("Invalid or expired session.", 401);
    }

    const allowedAdmins = adminEmailsRaw
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean);

    if (allowedAdmins.length === 0) {
      return errorResponse(
        "Admin panel is not configured yet (ADMIN_EMAILS env var missing).",
        500
      );
    }

    const userEmail = authData.user.email?.toLowerCase() || "";
    if (!userEmail || !allowedAdmins.includes(userEmail)) {
      return errorResponse(
        `Access denied for ${authData.user.email || "this account"}.`,
        403
      );
    }

    if (!serviceKey) {
      return errorResponse(
        "Admin database key is missing (set SUPABASE_SERVICE_ROLE_KEY or SUPABASE_SECRET_KEY).",
        500
      );
    }

    const supabaseAdmin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const [usersResult, conversationsResult, rateLimitsResult] =
      await Promise.all([
        supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
        supabaseAdmin
          .from("conversations")
          .select("id, user_id, title, messages, created_at, updated_at")
          .order("updated_at", { ascending: false })
          .limit(500),
        supabaseAdmin
          .from("ai_rate_limits")
          .select("user_id, window_started_at, request_count"),
      ]);

    if (usersResult.error) {
      console.error("Admin listUsers error:", usersResult.error);
      return errorResponse("Could not load users.", 500);
    }

    if (conversationsResult.error) {
      console.error("Admin conversations error:", conversationsResult.error);
      return errorResponse("Could not load conversations.", 500);
    }

    const authUsers = usersResult.data.users || [];
    const conversations = (conversationsResult.data || []) as ConversationRow[];
    const rateLimits = (rateLimitsResult.data || []) as RateLimitRow[];

    const emailByUserId = new Map<string, string>();
    for (const u of authUsers) {
      emailByUserId.set(u.id, u.email || u.id);
    }

    const rateByUserId = new Map<string, RateLimitRow>();
    for (const r of rateLimits) {
      rateByUserId.set(r.user_id, r);
    }

    const statsByUser = new Map<
      string,
      { conversations: number; prompts: number }
    >();

    let totalUserPrompts = 0;
    let totalMessages = 0;

    const formattedConversations = conversations.map((conv) => {
      const msgs = Array.isArray(conv.messages) ? conv.messages : [];
      const userPrompts = msgs
        .filter((m) => m.role === "user")
        .map((m) => m.content);

      totalUserPrompts += userPrompts.length;
      totalMessages += msgs.length;

      const current = statsByUser.get(conv.user_id) || {
        conversations: 0,
        prompts: 0,
      };
      current.conversations += 1;
      current.prompts += userPrompts.length;
      statsByUser.set(conv.user_id, current);

      return {
        id: conv.id,
        userId: conv.user_id,
        userEmail: emailByUserId.get(conv.user_id) || conv.user_id,
        title: conv.title,
        createdAt: conv.created_at,
        updatedAt: conv.updated_at,
        messageCount: msgs.length,
        userPrompts,
        messages: msgs,
      };
    });

    const formattedUsers = authUsers
      .map((u) => {
        const userStats = statsByUser.get(u.id) || {
          conversations: 0,
          prompts: 0,
        };
        const rl = rateByUserId.get(u.id);
        const videoPlan = isUserVideoPro(u);
        return {
          id: u.id,
          email: u.email || "(no email)",
          confirmed: Boolean(u.email_confirmed_at || u.confirmed_at),
          createdAt: u.created_at,
          lastSignInAt: u.last_sign_in_at || null,
          conversationCount: userStats.conversations,
          promptCount: userStats.prompts,
          recentRequests: rl?.request_count ?? 0,
          lastRequestAt: rl?.window_started_at ?? null,
          videoPro: videoPlan.isPro,
          videoProAdmin: videoPlan.isAdmin,
          videoProExpiresAt: videoPlan.expiresAt,
        };
      })
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );

    return NextResponse.json({
      stats: {
        totalUsers: formattedUsers.length,
        confirmedUsers: formattedUsers.filter((u) => u.confirmed).length,
        totalConversations: formattedConversations.length,
        totalUserPrompts,
        totalMessages,
        videoProUsers: formattedUsers.filter((u) => u.videoPro).length,
      },
      users: formattedUsers,
      conversations: formattedConversations,
    });
  } catch (error) {
    console.error("Admin API error:", error);
    return errorResponse("Failed to load admin data.", 500);
  }
}

export async function POST(request: NextRequest) {
  const authorization = request.headers.get("authorization");
  try {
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
    const adminEmailsRaw = process.env.ADMIN_EMAILS || "";

    if (!url || !publishableKey || !serviceKey) {
      return errorResponse("Admin Supabase configuration is missing.", 500);
    }

    const supabaseUserClient = createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authError } =
      await supabaseUserClient.auth.getUser(token);
    if (authError || !authData.user) {
      return errorResponse("Invalid or expired session.", 401);
    }

    const allowedAdmins = adminEmailsRaw
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean);
    const adminEmail = authData.user.email?.toLowerCase() || "";
    if (!adminEmail || !allowedAdmins.includes(adminEmail)) {
      return errorResponse("Admin access denied.", 403);
    }

    const body = await request.json();
    const targetUserId = String(body.userId || "").trim();
    const enablePro = Boolean(body.enablePro);
    const days = Math.min(365, Math.max(1, Number(body.days) || 30));

    if (!/^[0-9a-f-]{36}$/i.test(targetUserId)) {
      return errorResponse("Invalid user ID.", 400);
    }

    const supabaseAdmin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: existingUser, error: getErr } =
      await supabaseAdmin.auth.admin.getUserById(targetUserId);
    if (getErr || !existingUser.user) {
      return errorResponse("User not found.", 404);
    }

    const expiresAt = enablePro
      ? new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString()
      : null;

    const { error: updateErr } = await supabaseAdmin.auth.admin.updateUserById(
      targetUserId,
      {
        app_metadata: {
          ...(existingUser.user.app_metadata || {}),
          video_plan: enablePro ? "pro" : "free",
          video_plan_expires_at: expiresAt,
        },
      }
    );

    if (updateErr) {
      console.error("Failed to update user Video Pro plan:", updateErr);
      return errorResponse("Could not update subscription.", 500);
    }

    return NextResponse.json({
      success: true,
      userId: targetUserId,
      videoPro: enablePro,
      expiresAt,
    });
  } catch (error) {
    console.error("Admin subscription toggle error:", error);
    return errorResponse("Failed to update subscription.", 500);
  }
}
