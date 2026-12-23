import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  getUserPlanStatus,
  isUserVideoPro,
  PLUS_MUSIC_TOKENS,
  PRO_MUSIC_TOKENS,
} from "@/lib/billing";
import { MAX_GIFT_AMOUNT, MAX_TOKEN_CAP, readTokenStateFromMeta } from "@/lib/music-tokens";
import {
  listComplaintRecords,
  updateComplaintRecordStatus,
} from "@/lib/complaints";
import {
  checkMemoryRateLimit,
  isUserAccountBanned,
  isValidUuid,
  readJsonBodySafe,
  RequestValidationError,
} from "@/lib/security";

export const maxDuration = 60;

type Message = {
  role: "user" | "assistant";
  content: string;
  image?: string;
};

type ConversationRow = {
  id: string;
  user_id: string;
  title: string;
  messages?: Message[];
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

async function requireAdmin(request: NextRequest) {
  const authorization = request.headers.get("authorization");
  const token = authorization?.startsWith("Bearer ")
    ? authorization.slice(7)
    : "";

  if (!token) {
    return { error: errorResponse("Please sign in first.", 401) };
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const serviceKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  const adminEmailsRaw = process.env.ADMIN_EMAILS || "";

  if (!url || !publishableKey) {
    return { error: errorResponse("Supabase configuration is missing.", 500) };
  }

  const supabaseUserClient = createClient(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: authData, error: authError } =
    await supabaseUserClient.auth.getUser(token);

  if (authError || !authData.user) {
    return { error: errorResponse("Invalid or expired session.", 401) };
  }

  const allowedAdmins = adminEmailsRaw
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);

  if (allowedAdmins.length === 0) {
    return {
      error: errorResponse(
        "Admin panel is not configured yet (ADMIN_EMAILS env var missing).",
        500
      ),
    };
  }

  const adminEmail = authData.user.email?.toLowerCase() || "";
  const isConfirmedAdmin = Boolean(
    authData.user.email_confirmed_at || authData.user.confirmed_at
  );
  if (
    !adminEmail ||
    !isConfirmedAdmin ||
    isUserAccountBanned(authData.user) ||
    !allowedAdmins.includes(adminEmail)
  ) {
    return {
      error: errorResponse("Access denied.", 403),
    };
  }

  if (!serviceKey) {
    return {
      error: errorResponse(
        "Admin database key is missing (set SUPABASE_SERVICE_ROLE_KEY or SUPABASE_SECRET_KEY).",
        500
      ),
    };
  }

  const supabaseAdmin = createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return { error: null, adminEmail, supabaseAdmin };
}

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAdmin(request);
    if (auth.error || !auth.supabaseAdmin) return auth.error!;
    const { adminEmail, supabaseAdmin } = auth;

    const rate = checkMemoryRateLimit(`admin-get:${adminEmail}`, 60, 60_000);
    if (!rate.allowed) {
      return errorResponse("Too many admin requests. Please slow down.", 429);
    }

    const chatId = request.nextUrl.searchParams.get("chatId")?.trim() || "";
    if (chatId) {
      if (!isValidUuid(chatId)) {
        return errorResponse("Invalid conversation ID.", 400);
      }

      const { data: conv, error: convErr } = await supabaseAdmin
        .from("conversations")
        .select("id, user_id, title, messages, created_at, updated_at")
        .eq("id", chatId)
        .maybeSingle();

      if (convErr) {
        console.error("Admin single chat error:", convErr);
        return errorResponse("Could not load chat messages.", 500);
      }

      if (!conv) {
        return errorResponse("Conversation not found.", 404);
      }

      const rawMsgs = Array.isArray(conv.messages) ? conv.messages : [];
      const sanitizedMsgs = rawMsgs.map((m: Message) => ({
        role: m.role,
        content: typeof m.content === "string" ? m.content : "",
        ...(typeof m.image === "string" &&
        (!m.image.startsWith("data:") || m.image.length <= 1_200_000)
          ? { image: m.image }
          : {}),
      }));

      return NextResponse.json({
        id: conv.id,
        messages: sanitizedMsgs,
      });
    }

    const [usersResult, conversationsResult, rateLimitsResult, complaints] =
      await Promise.all([
        supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 1000 }),
        supabaseAdmin
          .from("conversations")
          .select("id, user_id, title, created_at, updated_at")
          .order("updated_at", { ascending: false })
          .limit(500),
        supabaseAdmin
          .from("ai_rate_limits")
          .select("user_id, window_started_at, request_count"),
        listComplaintRecords(60).catch(() => []),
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

    const formattedConversations = conversations.map((conv) => {
      const current = statsByUser.get(conv.user_id) || {
        conversations: 0,
        prompts: 0,
      };
      current.conversations += 1;
      statsByUser.set(conv.user_id, current);

      return {
        id: conv.id,
        userId: conv.user_id,
        userEmail: emailByUserId.get(conv.user_id) || conv.user_id,
        title: conv.title,
        createdAt: conv.created_at,
        updatedAt: conv.updated_at,
        messageCount: 0,
        userPrompts: [] as string[],
        messages: [] as Message[],
      };
    });

    const totalUserPrompts = rateLimits.reduce(
      (sum, row) => sum + (row.request_count || 0),
      0
    );
    const totalMessages = formattedConversations.length;

    const nowMs = Date.now();
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;

    const formattedUsers = authUsers
      .map((u) => {
        const userStats = statsByUser.get(u.id) || {
          conversations: 0,
          prompts: 0,
        };
        const rl = rateByUserId.get(u.id);
        const videoPlan = isUserVideoPro(u);
        const tokenState = readTokenStateFromMeta(
          u.app_metadata as Record<string, unknown> | undefined,
          u.email
        );
        const confirmed = Boolean(u.email_confirmed_at || u.confirmed_at);
        const adminApproved = Boolean(u.app_metadata?.account_approved);
        const createdMs = new Date(u.created_at).getTime();
        const isNew = Number.isFinite(createdMs) && nowMs - createdMs <= sevenDaysMs;
        const fullName =
          typeof u.user_metadata?.full_name === "string"
            ? u.user_metadata.full_name
            : typeof u.user_metadata?.name === "string"
              ? u.user_metadata.name
              : null;

        return {
          id: u.id,
          email: u.email || "(no email)",
          name: fullName,
          confirmed,
          adminApproved,
          approvedAt:
            typeof u.app_metadata?.approved_at === "string"
              ? u.app_metadata.approved_at
              : null,
          isNew,
          createdAt: u.created_at,
          lastSignInAt: u.last_sign_in_at || null,
          conversationCount: userStats.conversations,
          promptCount: userStats.prompts,
          recentRequests: rl?.request_count ?? 0,
          lastRequestAt: rl?.window_started_at ?? null,
          videoPro: videoPlan.isPro,
          astrionPlan: videoPlan.plan,
          canWebsite: videoPlan.canWebsite,
          videoProAdmin: videoPlan.isAdmin,
          videoProExpiresAt: videoPlan.expiresAt,
          musicTokens: tokenState.tokens,
          infiniteTokens: tokenState.isInfinite,
        };
      })
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );

    const emailDeliveryConfigured = Boolean(
      process.env.GMAIL_APP_PASSWORD ||
        process.env.SMTP_PASS ||
        process.env.RESEND_API_KEY ||
        process.env.WEB3FORMS_ACCESS_KEY
    );

    return NextResponse.json({
      stats: {
        totalUsers: formattedUsers.length,
        confirmedUsers: formattedUsers.filter((u) => u.confirmed).length,
        pendingUsers: formattedUsers.filter(
          (u) => !u.confirmed || !u.adminApproved
        ).length,
        newUsers: formattedUsers.filter((u) => u.isNew).length,
        totalConversations: formattedConversations.length,
        totalUserPrompts,
        totalMessages,
        videoProUsers: formattedUsers.filter((u) => u.videoPro).length,
        openComplaints: complaints.filter((c) => c.status !== "resolved").length,
      },
      emailDeliveryConfigured,
      users: formattedUsers,
      conversations: formattedConversations,
      complaints,
    });
  } catch (error) {
    console.error("Admin API error:", error);
    return errorResponse("Failed to load admin data.", 500);
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireAdmin(request);
    if (auth.error || !auth.supabaseAdmin) return auth.error!;
    const { adminEmail, supabaseAdmin } = auth;

    const rate = checkMemoryRateLimit(`admin-post:${adminEmail}`, 40, 60_000);
    if (!rate.allowed) {
      return errorResponse("Too many admin actions. Please slow down.", 429);
    }

    const body = await readJsonBodySafe(request, 32 * 1024);
    const rawAction = typeof body.action === "string" ? body.action.trim() : "";

    if (
      rawAction === "resolve_complaint" ||
      rawAction === "reopen_complaint"
    ) {
      const complaintId = String(body.complaintId || "").trim();
      if (!complaintId || !/^[a-z0-9-]{4,36}$/i.test(complaintId)) {
        return errorResponse("Invalid complaint ID.", 400);
      }
      const nextStatus =
        rawAction === "resolve_complaint" ? "resolved" : "new";
      const ok = await updateComplaintRecordStatus(complaintId, nextStatus);
      if (!ok) {
        return errorResponse("Complaint record not found.", 404);
      }
      return NextResponse.json({
        success: true,
        complaintId,
        status: nextStatus,
      });
    }

    const targetUserId = String(body.userId || "").trim();
    const action =
      rawAction || (body.enablePro ? "make_pro" : "revoke_pro");
    const lifetime =
      body.lifetime === true || body.days === 0 || body.days === "0";
    const parsedDays =
      typeof body.days === "number"
        ? body.days
        : typeof body.days === "string" && body.days.trim() !== ""
          ? Number(body.days)
          : 30;
    const days = lifetime
      ? 0
      : Math.min(3650, Math.max(1, Number.isFinite(parsedDays) ? Math.round(parsedDays) : 30));

    if (!isValidUuid(targetUserId)) {
      return errorResponse("Invalid user ID.", 400);
    }

    if (
      ![
        "approve",
        "make_plus",
        "make_pro",
        "approve_and_pro",
        "revoke_pro",
        "gift_tokens",
        "toggle_infinite_tokens",
      ].includes(action)
    ) {
      return errorResponse("Unsupported admin action.", 400);
    }

    const { data: existingUser, error: getErr } =
      await supabaseAdmin.auth.admin.getUserById(targetUserId);
    if (getErr || !existingUser.user) {
      return errorResponse("User not found.", 404);
    }

    const currentMeta = existingUser.user.app_metadata || {};
    const shouldApprove = action === "approve" || action === "approve_and_pro";
    const shouldEnablePlus = action === "make_plus";
    const shouldEnablePro = action === "make_pro" || action === "approve_and_pro";
    const shouldRevokePro = action === "revoke_pro";
    const isGiftTokens = action === "gift_tokens";
    const isToggleInfinite = action === "toggle_infinite_tokens";

    const nextMeta: Record<string, unknown> = {
      ...currentMeta,
      last_admin_action: action,
      last_admin_actor: adminEmail,
      last_admin_at: new Date().toISOString(),
    };
    const nowIso = new Date().toISOString();

    if (shouldApprove) {
      nextMeta.account_approved = true;
      nextMeta.approved_at = nowIso;
      nextMeta.approved_by = adminEmail;
    }

    let nextExpiresAt: string | null =
      typeof currentMeta.video_plan_expires_at === "string"
        ? currentMeta.video_plan_expires_at
        : null;

    if (shouldEnablePlus) {
      nextExpiresAt = lifetime
        ? null
        : new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
      nextMeta.astrion_plan = "plus";
      nextMeta.video_plan = "pro";
      nextMeta.video_plan_expires_at = nextExpiresAt;
      const curTok = Number(currentMeta.music_tokens ?? 0);
      const safeCur = Number.isFinite(curTok) && curTok >= 0 ? Math.floor(curTok) : 0;
      nextMeta.music_tokens = Math.min(MAX_TOKEN_CAP, safeCur + PLUS_MUSIC_TOKENS);
    } else if (shouldEnablePro) {
      nextExpiresAt = lifetime
        ? null
        : new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
      nextMeta.astrion_plan = "pro";
      nextMeta.video_plan = "pro";
      nextMeta.video_plan_expires_at = nextExpiresAt;
      const curTok = Number(currentMeta.music_tokens ?? 0);
      const safeCur = Number.isFinite(curTok) && curTok >= 0 ? Math.floor(curTok) : 0;
      nextMeta.music_tokens = Math.min(MAX_TOKEN_CAP, safeCur + PRO_MUSIC_TOKENS);
    } else if (shouldRevokePro) {
      nextExpiresAt = null;
      nextMeta.astrion_plan = "free";
      nextMeta.video_plan = "free";
      nextMeta.video_plan_expires_at = null;
    } else if (isGiftTokens) {
      const rawAmt = Number(body.amount ?? 150);
      const giftAmt =
        Number.isFinite(rawAmt) && rawAmt > 0
          ? Math.min(MAX_GIFT_AMOUNT, Math.floor(rawAmt))
          : 150;
      const curTok = Number(currentMeta.music_tokens ?? 0);
      const safeCur = Number.isFinite(curTok) && curTok >= 0 ? Math.floor(curTok) : 0;
      nextMeta.music_tokens = Math.min(MAX_TOKEN_CAP, safeCur + giftAmt);
      nextMeta.last_token_gift_by = adminEmail;
      nextMeta.last_token_gift_at = nowIso;
    } else if (isToggleInfinite) {
      nextMeta.infinite_tokens = Boolean(body.infinite);
      nextMeta.last_token_gift_by = adminEmail;
      nextMeta.last_token_gift_at = nowIso;
    }

    const updateAttributes: {
      app_metadata: Record<string, unknown>;
      email_confirm?: boolean;
    } = {
      app_metadata: nextMeta,
    };

    if (shouldApprove) {
      updateAttributes.email_confirm = true;
    }

    const { data: updatedData, error: updateErr } =
      await supabaseAdmin.auth.admin.updateUserById(
        targetUserId,
        updateAttributes
      );

    if (updateErr) {
      console.error("Failed to update user:", updateErr);
      return errorResponse("Could not update user record.", 500);
    }

    const updatedUser = updatedData.user || existingUser.user;
    const planAfter = getUserPlanStatus({
      email: updatedUser.email,
      app_metadata: nextMeta,
    });

    const tokenAfter = readTokenStateFromMeta(
      nextMeta,
      updatedUser.email
    );

    return NextResponse.json({
      success: true,
      userId: targetUserId,
      confirmed: Boolean(
        shouldApprove ||
          updatedUser.email_confirmed_at ||
          updatedUser.confirmed_at
      ),
      adminApproved: Boolean(nextMeta.account_approved),
      approvedAt:
        typeof nextMeta.approved_at === "string" ? nextMeta.approved_at : null,
      videoPro: planAfter.canVideo,
      astrionPlan: planAfter.plan,
      canWebsite: planAfter.canWebsite,
      expiresAt: planAfter.expiresAt,
      musicTokens: tokenAfter.tokens,
      infiniteTokens: tokenAfter.isInfinite,
    });
  } catch (error) {
    if (error instanceof RequestValidationError) {
      return errorResponse(error.message, error.status);
    }
    console.error("Admin user update error:", error);
    return errorResponse("Failed to update user record.", 500);
  }
}
