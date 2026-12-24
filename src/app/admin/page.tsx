"use client";
/* eslint-disable @next/next/no-img-element */

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { AstrionLogo } from "@/components/AstrionLogo";

type Message = {
  role: "user" | "assistant";
  content: string;
  image?: string;
};

type AdminUser = {
  id: string;
  email: string;
  name?: string | null;
  confirmed: boolean;
  adminApproved: boolean;
  approvedAt?: string | null;
  isNew: boolean;
  createdAt: string;
  lastSignInAt: string | null;
  conversationCount: number;
  promptCount: number;
  recentRequests: number;
  lastRequestAt: string | null;
  videoPro: boolean;
  astrionPlan?: "free" | "plus" | "pro";
  canWebsite?: boolean;
  videoProAdmin?: boolean;
  videoProExpiresAt: string | null;
  musicTokens?: number;
  infiniteTokens?: boolean;
};

type AdminConversation = {
  id: string;
  userId: string;
  userEmail: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  userPrompts: string[];
  messages: Message[];
};

type AdminComplaint = {
  id: string;
  userId: string | null;
  userEmail: string;
  category: string;
  subject: string;
  message: string;
  createdAt: string;
  emailSent: boolean;
  emailProvider: string | null;
  status: "new" | "resolved";
};

type AdminStats = {
  totalUsers: number;
  confirmedUsers: number;
  pendingUsers?: number;
  newUsers?: number;
  totalConversations: number;
  totalUserPrompts: number;
  totalMessages: number;
  videoProUsers?: number;
  openComplaints?: number;
};

function formatDate(value: string | null) {
  if (!value) return "—";
  try {
    return new Date(value).toLocaleString();
  } catch {
    return value;
  }
}

export default function AdminPage() {
  const supabase = useMemo(() => createClient(), []);
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [conversations, setConversations] = useState<AdminConversation[]>([]);
  const [complaints, setComplaints] = useState<AdminComplaint[]>([]);
  const [emailDeliveryConfigured, setEmailDeliveryConfigured] = useState<boolean>(true);

  const [tab, setTab] = useState<"users" | "chats" | "complaints">("users");
  const [userFilter, setUserFilter] = useState<"all" | "pending" | "pro" | "free">("all");
  const [proDurationDays, setProDurationDays] = useState<number>(30);
  const [search, setSearch] = useState("");
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [expandedChatId, setExpandedChatId] = useState<string | null>(null);
  const [loadingChatId, setLoadingChatId] = useState<string | null>(null);
  const [togglingUserId, setTogglingUserId] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState("");

  useEffect(() => {
    let mounted = true;
    supabase.auth.getUser().then(({ data }) => {
      if (!mounted) return;
      setUser(data.user);
      setAuthChecked(true);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!mounted) return;
      setUser(session?.user ?? null);
      setAuthChecked(true);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [supabase]);

  const fetchWithAdminAuth = useCallback(
    async (url: string, init?: RequestInit) => {
      const { data: sessionData, error: sessionError } =
        await supabase.auth.getSession();
      if (sessionError || !sessionData.session) {
        throw new Error("Please sign in first.");
      }

      const doFetch = (token: string) =>
        fetch(url, {
          ...init,
          headers: {
            ...(init?.headers || {}),
            Authorization: `Bearer ${token}`,
          },
        });

      let response = await doFetch(sessionData.session.access_token);
      if (response.status === 401) {
        const refreshed = await supabase.auth.refreshSession().catch(() => null);
        const freshToken = refreshed?.data?.session?.access_token;
        if (freshToken) {
          response = await doFetch(freshToken);
        }
      }
      return response;
    },
    [supabase]
  );

  const fetchAdminPayload = useCallback(async () => {
    const response = await fetchWithAdminAuth("/api/admin");
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || "Could not load admin panel.");
    }

    return data as {
      stats: AdminStats;
      users: AdminUser[];
      conversations: AdminConversation[];
      complaints?: AdminComplaint[];
      emailDeliveryConfigured?: boolean;
    };
  }, [fetchWithAdminAuth]);

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await fetchAdminPayload();
      setStats(data.stats);
      setUsers(data.users || []);
      setConversations(data.conversations || []);
      setComplaints(data.complaints || []);
      setEmailDeliveryConfigured(Boolean(data.emailDeliveryConfigured));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load admin.");
    } finally {
      setLoading(false);
    }
  }, [fetchAdminPayload]);

  useEffect(() => {
    if (!user) return;
    let active = true;

    fetchAdminPayload()
      .then((data) => {
        if (!active) return;
        setError("");
        setStats(data.stats);
        setUsers(data.users || []);
        setConversations(data.conversations || []);
        setComplaints(data.complaints || []);
        setEmailDeliveryConfigured(Boolean(data.emailDeliveryConfigured));
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to load admin.");
      });

    return () => {
      active = false;
    };
  }, [user, fetchAdminPayload]);

  const query = search.trim().toLowerCase();

  const pendingUsers = useMemo(
    () => users.filter((u) => !u.confirmed || !u.adminApproved || u.isNew),
    [users]
  );

  const needsApprovalUsers = useMemo(
    () => users.filter((u) => !u.confirmed || !u.adminApproved),
    [users]
  );

  const filteredUsers = useMemo(() => {
    return users.filter((u) => {
      if (userFilter === "pending" && u.confirmed && u.adminApproved && !u.isNew) {
        return false;
      }
      if (userFilter === "pro" && !u.videoPro) return false;
      if (userFilter === "free" && u.videoPro) return false;
      if (!query) return true;
      return (
        u.email.toLowerCase().includes(query) ||
        (u.name || "").toLowerCase().includes(query) ||
        u.id.toLowerCase().includes(query)
      );
    });
  }, [users, userFilter, query]);

  const filteredComplaints = useMemo(() => {
    if (!query) return complaints;
    return complaints.filter(
      (c) =>
        c.userEmail.toLowerCase().includes(query) ||
        c.subject.toLowerCase().includes(query) ||
        c.message.toLowerCase().includes(query) ||
        c.category.toLowerCase().includes(query)
    );
  }, [complaints, query]);

  async function toggleComplaintStatus(item: AdminComplaint) {
    setTogglingUserId(item.id);
    setError("");
    setActionNotice("");
    try {
      const action =
        item.status === "resolved" ? "reopen_complaint" : "resolve_complaint";
      const res = await fetchWithAdminAuth("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ complaintId: item.id, action }),
      });
      const result = await res.json();
      if (!res.ok) {
        throw new Error(result.error || "Could not update complaint.");
      }
      const nextStatus = result.status as "new" | "resolved";
      setComplaints((prev) =>
        prev.map((c) => (c.id === item.id ? { ...c, status: nextStatus } : c))
      );
      setActionNotice(
        nextStatus === "resolved"
          ? `Marked complaint #${item.id} resolved`
          : `Reopened complaint #${item.id}`
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not update complaint.");
    } finally {
      setTogglingUserId(null);
    }
  }

  const filteredConversations = useMemo(() => {
    return conversations.filter((conv) => {
      if (selectedUserId && conv.userId !== selectedUserId) {
        return false;
      }
      if (!query) return true;
      if (conv.userEmail.toLowerCase().includes(query)) return true;
      if (conv.title.toLowerCase().includes(query)) return true;
      return conv.messages.some((m) =>
        m.content.toLowerCase().includes(query)
      );
    });
  }, [conversations, selectedUserId, query]);

  async function toggleExpandChat(conv: AdminConversation) {
    if (expandedChatId === conv.id) {
      setExpandedChatId(null);
      return;
    }
    setExpandedChatId(conv.id);
    if (conv.messages.length > 0) return;

    setLoadingChatId(conv.id);
    try {
      const res = await fetchWithAdminAuth(
        `/api/admin?chatId=${encodeURIComponent(conv.id)}`
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Could not load chat messages.");
      }
      const loadedMsgs = Array.isArray(data.messages) ? (data.messages as Message[]) : [];
      setConversations((prev) =>
        prev.map((c) =>
          c.id === conv.id
            ? {
                ...c,
                messages: loadedMsgs,
                messageCount: loadedMsgs.length,
              }
            : c
        )
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not load chat.");
    } finally {
      setLoadingChatId(null);
    }
  }

  async function giftUserTokens(
    target: AdminUser,
    options: { amount?: number; infinite?: boolean }
  ) {
    setTogglingUserId(target.id);
    setError("");
    setActionNotice("");
    try {
      const action =
        options.infinite !== undefined ? "toggle_infinite_tokens" : "gift_tokens";
      const response = await fetchWithAdminAuth("/api/admin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: target.id,
          action,
          ...(options.amount ? { amount: options.amount } : {}),
          ...(options.infinite !== undefined
            ? { infinite: options.infinite }
            : {}),
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Could not gift tokens.");
      }

      setUsers((prev) =>
        prev.map((u) =>
          u.id === target.id
            ? {
                ...u,
                musicTokens: Number(result.musicTokens ?? u.musicTokens ?? 0),
                infiniteTokens: Boolean(result.infiniteTokens),
              }
            : u
        )
      );

      setActionNotice(
        options.infinite !== undefined
          ? options.infinite
            ? `Granted ∞ Infinite tokens to ${target.email}`
            : `Removed ∞ Infinite tokens from ${target.email}`
          : `Gifted +${options.amount || 150} tokens to ${target.email}`
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not gift tokens.");
    } finally {
      setTogglingUserId(null);
    }
  }

  async function runUserAction(
    target: AdminUser,
    action: "approve" | "make_plus" | "make_pro" | "approve_and_pro" | "revoke_pro"
  ) {
    setTogglingUserId(target.id);
    setError("");
    setActionNotice("");
    try {
      const response = await fetchWithAdminAuth("/api/admin", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          userId: target.id,
          action,
          days: proDurationDays,
          lifetime: proDurationDays === 0,
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || "Could not update user.");
      }

      const nextUsers = users.map((u) =>
        u.id === target.id
          ? {
              ...u,
              confirmed: Boolean(result.confirmed),
              adminApproved: Boolean(result.adminApproved),
              approvedAt: result.approvedAt || u.approvedAt || null,
              videoPro: Boolean(result.videoPro),
              astrionPlan: result.astrionPlan || u.astrionPlan,
              canWebsite: Boolean(result.canWebsite),
              videoProExpiresAt: result.expiresAt || null,
              musicTokens:
                result.musicTokens !== undefined
                  ? Number(result.musicTokens)
                  : u.musicTokens,
            }
          : u
      );
      setUsers(nextUsers);
      setStats((prev) =>
        prev
          ? {
              ...prev,
              confirmedUsers: nextUsers.filter((u) => u.confirmed).length,
              pendingUsers: nextUsers.filter(
                (u) => !u.confirmed || !u.adminApproved
              ).length,
              videoProUsers: nextUsers.filter((u) => u.videoPro).length,
            }
          : prev
      );

      const actionLabel =
        action === "approve"
          ? `Approved ${target.email}`
          : action === "make_plus"
            ? `Activated ASTRION Plus (+500 🪙) for ${target.email}`
            : action === "approve_and_pro"
              ? `Approved & activated ASTRION Pro (+1000 🪙) for ${target.email}`
              : action === "make_pro"
                ? `Activated ASTRION Pro (+1000 🪙) for ${target.email}`
                : `Revoked paid plan for ${target.email}`;
      setActionNotice(actionLabel);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not update user.");
    } finally {
      setTogglingUserId(null);
    }
  }

  if (!authChecked) {
    return (
      <main className="admin-page">
        <div className="admin-card">Checking session...</div>
      </main>
    );
  }

  if (!user) {
    return (
      <main className="admin-page">
        <div className="admin-card">
          <div className="brand-logo">
            <AstrionLogo size={32} />
            ASTRION ADMIN
          </div>
          <p className="muted" style={{ margin: "16px 0 24px" }}>
            Please sign in with your admin account first.
          </p>
          <Link href="/" className="admin-primary-link">
            Go to Sign In
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="admin-shell">
      <header className="admin-header">
        <div>
          <div className="admin-title">
            <AstrionLogo size={26} />
            ASTRION Admin Panel
          </div>
          <p className="admin-sub">Signed in as {user.email}</p>
        </div>

        <div className="admin-actions">
          <button
            type="button"
            className="admin-btn"
            onClick={loadAdminData}
            disabled={loading}
          >
            {loading ? "Refreshing..." : "↻ Refresh"}
          </button>
          <Link href="/" className="admin-btn">
            ← Back to Chat
          </Link>
        </div>
      </header>

      {error && (
        <div className="admin-error">
          <strong>Admin Access Error:</strong> {error}
        </div>
      )}

      {actionNotice && (
        <div className="admin-success">
          <span>✓ {actionNotice}</span>
          <button type="button" onClick={() => setActionNotice("")}>
            ×
          </button>
        </div>
      )}

      {!stats && !error && (
        <div className="admin-empty-box">Loading users and admin records...</div>
      )}

      {stats && (
        <section className="admin-stats">
          <div className="admin-stat-card">
            <span>TOTAL USERS</span>
            <strong>{stats.totalUsers}</strong>
          </div>
          <div className="admin-stat-card">
            <span>NEEDS APPROVAL</span>
            <strong>{needsApprovalUsers.length}</strong>
          </div>
          <div className="admin-stat-card">
            <span>PAID PLANS ($5 / $10)</span>
            <strong>{stats.videoProUsers ?? 0}</strong>
          </div>
          <div className="admin-stat-card">
            <span>CONVERSATIONS</span>
            <strong>{stats.totalConversations}</strong>
          </div>
        </section>
      )}

      <section className="admin-toolbar">
        <div className="admin-tabs">
          <button
            type="button"
            className={`admin-tab ${tab === "users" ? "active" : ""}`}
            onClick={() => setTab("users")}
          >
            Users ({filteredUsers.length})
            {needsApprovalUsers.length > 0 && (
              <span className="admin-tab-count">{needsApprovalUsers.length}</span>
            )}
          </button>
          <button
            type="button"
            className={`admin-tab ${tab === "chats" ? "active" : ""}`}
            onClick={() => setTab("chats")}
          >
            Chat Searches &amp; Data ({filteredConversations.length})
          </button>
          <button
            type="button"
            className={`admin-tab ${tab === "complaints" ? "active" : ""}`}
            onClick={() => setTab("complaints")}
          >
            📩 Complaints ({filteredComplaints.length})
            {complaints.filter((c) => c.status !== "resolved").length > 0 && (
              <span className="admin-tab-count">
                {complaints.filter((c) => c.status !== "resolved").length}
              </span>
            )}
          </button>
        </div>

        <input
          type="search"
          className="admin-search"
          placeholder="Search by user email, prompt, or reply..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </section>

      {selectedUserId && (
        <div className="admin-filter-pill">
          <span>
            Filtering chats for:{" "}
            <strong>
              {users.find((u) => u.id === selectedUserId)?.email ||
                selectedUserId}
            </strong>
          </span>
          <button type="button" onClick={() => setSelectedUserId(null)}>
            Clear filter ×
          </button>
        </div>
      )}

      {tab === "users" ? (
        <>
          <div className="admin-user-controls">
            <div className="admin-filter-pills">
              {(
                [
                  { id: "all", label: `All Users (${users.length})` },
                  { id: "pending", label: `🆕 New & Pending (${pendingUsers.length})` },
                  { id: "pro", label: `⭐ Pro (${users.filter((u) => u.videoPro).length})` },
                  { id: "free", label: `Free (${users.filter((u) => !u.videoPro).length})` },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={`admin-pill-btn ${userFilter === f.id ? "active" : ""}`}
                  onClick={() => setUserFilter(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <label className="admin-duration-select">
              <span>Pro Duration:</span>
              <select
                value={proDurationDays}
                onChange={(e) => setProDurationDays(Number(e.target.value))}
              >
                <option value={30}>30 Days</option>
                <option value={90}>90 Days</option>
                <option value={365}>1 Year</option>
                <option value={0}>Lifetime</option>
              </select>
            </label>
          </div>

          <section className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>User / Email</th>
                  <th>Approval Status</th>
                  <th>Plan</th>
                  <th>Chats / Prompts</th>
                  <th>Joined</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredUsers.map((u) => {
                  const needsApproval = !u.confirmed || !u.adminApproved;
                  const busy = togglingUserId === u.id;
                  return (
                    <tr key={u.id} className={needsApproval ? "admin-row-pending" : ""}>
                      <td>
                        <div className="admin-user-cell">
                          <span className="admin-user-email">
                            {u.email}
                            {u.isNew && <span className="admin-new-tag">NEW</span>}
                          </span>
                          {u.name && <span className="admin-user-sub">{u.name}</span>}
                          <span className="admin-user-sub">
                            Last sign in: {formatDate(u.lastSignInAt)}
                          </span>
                        </div>
                      </td>
                      <td>
                        <span
                          className={`admin-badge ${
                            needsApproval ? "pending" : "ok"
                          }`}
                        >
                          {!u.confirmed
                            ? "Pending Email"
                            : !u.adminApproved
                              ? "Needs Approval"
                              : "✓ Approved"}
                        </span>
                      </td>
                      <td>
                        <div className="admin-user-cell">
                          <span className={`admin-badge ${u.videoPro ? "ok" : "pending"}`}>
                            {u.videoProAdmin
                              ? "Admin (Free Pro)"
                              : u.astrionPlan === "pro" || u.canWebsite
                                ? "👑 ASTRION Pro"
                                : u.videoPro
                                  ? "⚡ ASTRION Plus"
                                  : "Free"}
                          </span>
                          {u.videoPro && !u.videoProAdmin && (
                            <span className="admin-user-sub">
                              {u.videoProExpiresAt
                                ? `Expires: ${formatDate(u.videoProExpiresAt)}`
                                : "Lifetime"}
                            </span>
                          )}
                        </div>
                      </td>
                      <td>
                        <div>
                          {u.conversationCount} chats · {u.promptCount} prompts
                        </div>
                        <div className="admin-user-sub">
                          Music:{" "}
                          {u.infiniteTokens
                            ? "🪙 ∞ Infinite"
                            : `🪙 ${u.musicTokens ?? 0} tokens`}
                        </div>
                      </td>
                      <td>{formatDate(u.createdAt)}</td>
                      <td>
                        <div className="admin-row-actions">
                          {needsApproval && (
                            <button
                              type="button"
                              className="admin-mini-btn approve"
                              disabled={busy}
                              onClick={() => void runUserAction(u, "approve")}
                            >
                              {busy ? "Updating..." : "✓ Approve"}
                            </button>
                          )}
                          {needsApproval && !u.videoPro && !u.videoProAdmin && (
                            <button
                              type="button"
                              className="admin-mini-btn pro"
                              disabled={busy}
                              onClick={() =>
                                void runUserAction(u, "approve_and_pro")
                              }
                            >
                              {busy ? "..." : "✓ Approve & Pro"}
                            </button>
                          )}
                          {!u.videoProAdmin && (
                            <>
                              <button
                                type="button"
                                className={`admin-mini-btn ${
                                  u.astrionPlan === "plus" ? "active" : "pro"
                                }`}
                                disabled={busy}
                                onClick={() => void runUserAction(u, "make_plus")}
                              >
                                {busy ? "..." : "⚡ Plus ($5)"}
                              </button>
                              <button
                                type="button"
                                className={`admin-mini-btn ${
                                  u.astrionPlan === "pro" || u.canWebsite
                                    ? "active"
                                    : "pro"
                                }`}
                                disabled={busy}
                                onClick={() => void runUserAction(u, "make_pro")}
                              >
                                {busy ? "..." : "👑 Pro ($10)"}
                              </button>
                              {u.videoPro && (
                                <button
                                  type="button"
                                  className="admin-mini-btn"
                                  disabled={busy}
                                  onClick={() => void runUserAction(u, "revoke_pro")}
                                >
                                  Revoke
                                </button>
                              )}
                            </>
                          )}
                          <button
                            type="button"
                            className="admin-mini-btn pro"
                            disabled={busy}
                            onClick={() =>
                              void giftUserTokens(u, { amount: 150 })
                            }
                          >
                            +150 🪙
                          </button>
                          <button
                            type="button"
                            className="admin-mini-btn pro"
                            disabled={busy}
                            onClick={() =>
                              void giftUserTokens(u, { amount: 500 })
                            }
                          >
                            +500 🪙
                          </button>
                          {!u.videoProAdmin && (
                            <button
                              type="button"
                              className={`admin-mini-btn ${
                                u.infiniteTokens ? "active" : ""
                              }`}
                              disabled={busy}
                              onClick={() =>
                                void giftUserTokens(u, {
                                  infinite: !u.infiniteTokens,
                                })
                              }
                            >
                              {u.infiniteTokens ? "∞ ON" : "Set ∞"}
                            </button>
                          )}
                          <button
                            type="button"
                            className="admin-mini-btn"
                            onClick={() => {
                              setSelectedUserId(u.id);
                              setTab("chats");
                            }}
                          >
                            View Chats
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {filteredUsers.length === 0 && (
                  <tr>
                    <td colSpan={6} className="admin-empty">
                      No matching users found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </section>
        </>
      ) : tab === "complaints" ? (
        <section className="admin-chats">
          {!emailDeliveryConfigured && (
            <div className="admin-error" style={{ borderColor: "#594b9e", background: "#1b1833", color: "#dcd4ff" }}>
              <strong>Gmail Forwarding Setup:</strong> Complaints abhi Admin Panel mein save ho rahi hain. Seedha apne Gmail inbox par automatic email paane ke liye Vercel Environment Variables mein{" "}
              <code>GMAIL_APP_PASSWORD</code> (Google Account → Security → App Passwords) ya{" "}
              <code>RESEND_API_KEY</code> add karein.
            </div>
          )}

          {filteredComplaints.map((c) => (
            <article className="admin-chat-card" key={c.id}>
              <div className="admin-chat-top">
                <div>
                  <div className="admin-chat-user">
                    {c.userEmail} · <span className="admin-new-tag">{c.category}</span>
                  </div>
                  <h2 className="admin-chat-title">{c.subject}</h2>
                  <div className="admin-chat-meta">
                    {formatDate(c.createdAt)} ·{" "}
                    {c.emailSent
                      ? `✓ Sent to Gmail (${c.emailProvider || "email"})`
                      : "Saved in Admin Inbox"}
                  </div>
                </div>
                <div className="admin-row-actions">
                  <span
                    className={`admin-badge ${
                      c.status === "resolved" ? "ok" : "pending"
                    }`}
                  >
                    {c.status === "resolved" ? "Resolved" : "Open"}
                  </span>
                  <a
                    href={`mailto:${encodeURIComponent(c.userEmail)}?subject=${encodeURIComponent(`Re: ${c.subject}`)}`}
                    className="admin-mini-btn"
                    style={{ textDecoration: "none" }}
                  >
                    ✉ Reply
                  </a>
                  <button
                    type="button"
                    className={`admin-mini-btn ${c.status === "resolved" ? "" : "approve"}`}
                    disabled={togglingUserId === c.id}
                    onClick={() => void toggleComplaintStatus(c)}
                  >
                    {c.status === "resolved" ? "Reopen" : "✓ Mark Resolved"}
                  </button>
                </div>
              </div>
              <div className="admin-thread-text" style={{ marginTop: 12 }}>
                {c.message}
              </div>
            </article>
          ))}

          {filteredComplaints.length === 0 && !loading && (
            <div className="admin-empty-box">
              No user complaints submitted yet.
            </div>
          )}
        </section>
      ) : (
        <section className="admin-chats">
          {filteredConversations.map((conv) => {
            const isExpanded = expandedChatId === conv.id;
            return (
              <article className="admin-chat-card" key={conv.id}>
                <div className="admin-chat-top">
                  <div>
                    <div className="admin-chat-user">{conv.userEmail}</div>
                    <h2 className="admin-chat-title">{conv.title}</h2>
                    <div className="admin-chat-meta">
                      Updated {formatDate(conv.updatedAt)}
                      {conv.messages.length > 0
                        ? ` · ${conv.messages.length} messages`
                        : ""}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="admin-mini-btn"
                    disabled={loadingChatId === conv.id}
                    onClick={() => void toggleExpandChat(conv)}
                  >
                    {loadingChatId === conv.id
                      ? "Loading..."
                      : isExpanded
                        ? "Hide Full Chat"
                        : "View Full Chat"}
                  </button>
                </div>

                {isExpanded && (
                  <div className="admin-thread">
                    {loadingChatId === conv.id && conv.messages.length === 0 ? (
                      <div className="admin-empty-box">Loading chat messages...</div>
                    ) : conv.messages.length === 0 ? (
                      <div className="admin-empty-box">No messages in this conversation.</div>
                    ) : (
                      conv.messages.map((m, idx) => (
                      <div
                        key={idx}
                        className={`admin-thread-msg ${
                          m.role === "user" ? "user" : "assistant"
                        }`}
                      >
                        <strong>
                          {m.role === "user" ? conv.userEmail : "ASTRION AI"}
                        </strong>
                        <div className="admin-thread-text">{m.content}</div>
                        {m.image && (
                          <img
                            src={m.image}
                            alt={m.content || "Shared image"}
                            className="generated-image"
                            style={{ marginTop: 10, maxWidth: 300 }}
                          />
                        )}
                      </div>
                      ))
                    )}
                  </div>
                )}
              </article>
            );
          })}

          {filteredConversations.length === 0 && !loading && (
            <div className="admin-empty-box">
              No chat records match your current filter.
            </div>
          )}
        </section>
      )}
    </main>
  );
}
